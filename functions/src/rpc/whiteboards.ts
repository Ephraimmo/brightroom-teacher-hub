/**
 * Whiteboards (stage F4 of docs/plan/13-firebase-migration.md): port of
 * db/pending/P5-08-whiteboards.sql, with the same names, arguments and error codes.
 *
 * Collections (same names and columns as the tables):
 *   whiteboards/{id}
 *   whiteboard_pages/{id}   board_id, position (1..50, unique per board), items, version
 *
 * The owner edits; shared boards open read-only for the school's other staff.
 *
 * Not tested (developed only).
 */
import type { Transaction } from "firebase-admin/firestore";

import { requireUser } from "./auth.js";
import {
  col,
  db,
  getRow,
  int,
  iso,
  millis,
  newId,
  now,
  ref,
  rows,
  str,
  trimmed,
  type Row,
} from "./core.js";
import { fail } from "./fail.js";
import { validDrawing } from "./papers.js";
import { namesOf } from "./resources.js";
import { isInstitutionMember } from "./tenancy.js";
import type { RpcContext, RpcHandler } from "./types.js";

const MAX_PAGES = 50;

const pagesOf = (boardId: string, tx?: Transaction) =>
  rows(col("whiteboard_pages").where("board_id", "==", boardId), tx);

/** own_whiteboard(): the caller's own board at a school they're staff of; LBR03 otherwise. */
async function ownWhiteboard(ctx: RpcContext, boardId: string | null): Promise<Row> {
  const b = boardId ? await getRow("whiteboards", boardId) : null;
  if (
    !b ||
    b["owner_user_id"] !== ctx.uid ||
    !(await isInstitutionMember(ctx, String(b["institution_id"])))
  ) {
    fail("LBR03", "Whiteboard not found");
  }
  return b;
}

const validTitle = (v: unknown) => {
  const t = trimmed(v);
  if (t.length < 1 || t.length > 100) fail("LBRW1", "Invalid title");
  return t;
};

const createWhiteboard: RpcHandler = async (ctx) => {
  const uid = requireUser(ctx);
  const school = trimmed(ctx.args["p_institution_id"]);
  if (!(await isInstitutionMember(ctx, school))) {
    fail("42501", "Only this school's staff can do this");
  }
  const title = validTitle(ctx.args["p_title"]);
  const id = newId();
  const batch = db().batch();
  batch.create(ref("whiteboards", id), {
    institution_id: school,
    owner_user_id: uid,
    title,
    shared: false,
    archived: false,
    created_at: now(),
    updated_at: now(),
  });
  batch.create(ref("whiteboard_pages", newId()), {
    board_id: id,
    position: 1,
    items: [],
    version: 1,
  });
  await batch.commit();
  return id;
};

const updateWhiteboard: RpcHandler = async (ctx) => {
  const b = await ownWhiteboard(ctx, str(ctx.args["p_board_id"]));
  const title = validTitle(ctx.args["p_title"]);
  await ref("whiteboards", b.id!).update({
    title,
    shared: ctx.args["p_shared"] === true,
    archived: ctx.args["p_archived"] === true,
    updated_at: now(),
  });
  return null;
};

/** Adds a blank page after p_after (0 for the start); returns the new page id. */
const addWhiteboardPage: RpcHandler = async (ctx) => {
  const b = await ownWhiteboard(ctx, str(ctx.args["p_board_id"]));
  const id = newId();
  await db().runTransaction(async (tx) => {
    const pages = await pagesOf(b.id!, tx);
    const count = pages.length;
    if (count >= MAX_PAGES) fail("LBRW1", "A board can have at most 50 pages");
    const after = Math.max(int(ctx.args["p_after"]) ?? count, 0);
    for (const p of pages) {
      if (Number(p["position"]) > after) {
        tx.update(ref("whiteboard_pages", p.id!), { position: Number(p["position"]) + 1 });
      }
    }
    tx.create(ref("whiteboard_pages", id), {
      board_id: b.id,
      position: Math.min(after, count) + 1,
      items: [],
      version: 1,
    });
    tx.update(ref("whiteboards", b.id!), { updated_at: now() });
  });
  return id;
};

const deleteWhiteboardPage: RpcHandler = async (ctx) => {
  const pageId = str(ctx.args["p_page_id"]);
  const page = pageId ? await getRow("whiteboard_pages", pageId) : null;
  if (!page) fail("LBR03", "Page not found");
  const b = await ownWhiteboard(ctx, String(page["board_id"]));
  await db().runTransaction(async (tx) => {
    const pages = await pagesOf(b.id!, tx);
    const gone = pages.find((p) => p.id === page.id);
    if (!gone) fail("LBR03", "Page not found");
    if (pages.length <= 1) fail("LBRW1", "A board keeps at least one page");
    tx.delete(ref("whiteboard_pages", gone.id!));
    for (const p of pages) {
      if (Number(p["position"]) > Number(gone["position"])) {
        tx.update(ref("whiteboard_pages", p.id!), { position: Number(p["position"]) - 1 });
      }
    }
    tx.update(ref("whiteboards", b.id!), { updated_at: now() });
  });
  return null;
};

const saveWhiteboardPage: RpcHandler = async (ctx) => {
  const pageId = str(ctx.args["p_page_id"]);
  const page = pageId ? await getRow("whiteboard_pages", pageId) : null;
  if (!page) fail("LBR03", "Page not found");
  const b = await ownWhiteboard(ctx, String(page["board_id"]));
  const items = ctx.args["p_items"];
  if (!validDrawing(items)) fail("LBRW1", "Invalid drawing");
  const seen = int(ctx.args["p_version"]) ?? 0;
  return db().runTransaction(async (tx) => {
    const current = await getRow("whiteboard_pages", page.id!, tx);
    if (!current) fail("LBR03", "Page not found");
    const version = Number(current["version"]);
    if (version !== seen) fail("LBRW2", "Changed somewhere else");
    tx.update(ref("whiteboard_pages", page.id!), { items, version: version + 1 });
    tx.update(ref("whiteboards", b.id!), { updated_at: now() });
    return version + 1;
  });
};

const schoolWhiteboards: RpcHandler = async (ctx) => {
  const school = trimmed(ctx.args["p_institution_id"]);
  if (!(await isInstitutionMember(ctx, school))) {
    fail("42501", "Only this school's staff can do this");
  }
  const archived = ctx.args["p_archived"] === true;
  const list = (await rows(col("whiteboards").where("institution_id", "==", school)))
    .filter(
      (b) =>
        (b["archived"] === true) === archived &&
        (b["owner_user_id"] === ctx.uid || (b["shared"] === true && !archived)),
    )
    .sort(
      (a, b) =>
        Number(b["owner_user_id"] === ctx.uid) - Number(a["owner_user_id"] === ctx.uid) ||
        (millis(b["updated_at"]) ?? 0) - (millis(a["updated_at"]) ?? 0),
    )
    .slice(0, 300);
  const names = await namesOf(
    list.map((b) => b["owner_user_id"]),
    "A colleague",
  );
  const out: Row[] = [];
  for (const b of list) {
    out.push({
      id: b.id,
      title: b["title"],
      shared: b["shared"] === true,
      archived: b["archived"] === true,
      owner_name: names.get(String(b["owner_user_id"])) ?? "A colleague",
      is_mine: b["owner_user_id"] === ctx.uid,
      page_count: (await pagesOf(b.id!)).length,
      updated_at: iso(b["updated_at"]),
    });
  }
  return out;
};

const whiteboardPageList: RpcHandler = async (ctx) => {
  const id = str(ctx.args["p_board_id"]);
  const b = id ? await getRow("whiteboards", id) : null;
  if (
    !b ||
    !(await isInstitutionMember(ctx, String(b["institution_id"]))) ||
    !(b["owner_user_id"] === ctx.uid || b["shared"] === true)
  ) {
    fail("LBR03", "Whiteboard not found");
  }
  return (await pagesOf(b.id!))
    .sort((a, c) => Number(a["position"]) - Number(c["position"]))
    .map((p) => ({
      id: p.id,
      page_position: p["position"],
      items: p["items"] ?? [],
      version: p["version"],
    }));
};

export const WHITEBOARD_HANDLERS: Record<string, RpcHandler> = {
  create_whiteboard: createWhiteboard,
  update_whiteboard: updateWhiteboard,
  add_whiteboard_page: addWhiteboardPage,
  delete_whiteboard_page: deleteWhiteboardPage,
  save_whiteboard_page: saveWhiteboardPage,
  school_whiteboards: schoolWhiteboards,
  whiteboard_page_list: whiteboardPageList,
};
