/**
 * Sends queued notification deliveries (tracker P4-08). Run by the scheduled
 * job at /api/cron/notifications. The database picks the batch, re-checks
 * preferences and contact choices, and decides retries.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { usesFirebase } from "@/config/backend";
import { renderEmail, renderSms, toMsisdn } from "@/domain/message-templates";
import { logger } from "@/lib/logging/logger";

import { appUrl, sendClickatell, sendEmail, type SendOutcome } from "./messaging-providers.server";

interface Claimed {
  delivery_id: string;
  channel: "email" | "sms" | "whatsapp";
  attempts: number;
  user_id: string;
  email: string | null;
  phone: string | null;
  language: string;
  full_name: string | null;
  category: string;
  title: string;
  body: string;
  link_path: string | null;
}

export interface DispatchReport {
  claimed: number;
  sent: number;
  retry: number;
  failed: number;
  skipped: number;
}

async function sendOne(d: Claimed, baseUrl: string): Promise<SendOutcome> {
  const n = {
    title: d.title,
    body: d.body,
    linkPath: d.link_path,
    fullName: d.full_name,
    category: d.category,
  };
  if (d.channel === "email") {
    if (!d.email) return { outcome: "skipped", provider: "resend", reason: "no_email" };
    return sendEmail(d.email, renderEmail(n, baseUrl));
  }
  if (!d.phone) return { outcome: "skipped", provider: "clickatell", reason: "no_phone" };
  return sendClickatell(d.channel, toMsisdn(d.phone), renderSms(n, baseUrl));
}

type ServiceRpc = (
  name: "claim_notification_deliveries" | "record_notification_delivery",
  args: Record<string, unknown>,
) => Promise<{ data: unknown; error: unknown }>;

/** Supabase (service role) or, with Firebase, the notificationServer function. */
async function serviceRpc(): Promise<ServiceRpc> {
  if (usesFirebase()) {
    const { callNotificationServer } =
      await import("@/integrations/firebase/notification-server.server");
    return (name, args) => callNotificationServer(name, args);
  }
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const sb = supabaseAdmin as unknown as SupabaseClient;
  return async (name, args) => sb.rpc(name, args);
}

export async function dispatchNotifications(limit = 50): Promise<DispatchReport> {
  const db = { rpc: await serviceRpc() };
  const { data, error } = await db.rpc("claim_notification_deliveries", { p_limit: limit });
  if (error) throw error;
  const batch = (data as Claimed[] | null) ?? [];
  const report: DispatchReport = {
    claimed: batch.length,
    sent: 0,
    retry: 0,
    failed: 0,
    skipped: 0,
  };
  const baseUrl = appUrl();

  for (const delivery of batch) {
    const result = await sendOne(delivery, baseUrl);
    report[result.outcome] += 1;
    const { error: recordError } = await db.rpc("record_notification_delivery", {
      p_delivery_id: delivery.delivery_id,
      p_outcome: result.outcome,
      p_provider: result.provider,
      p_message_id: result.outcome === "sent" ? result.messageId : null,
      p_reason: result.outcome === "sent" ? null : result.reason,
    });
    if (recordError) {
      // It stays 'sending' and is retried after 15 minutes.
      logger.error("notifications.record_failed", { deliveryId: delivery.delivery_id });
    }
  }
  logger.info("notifications.dispatched", { ...report });
  return report;
}
