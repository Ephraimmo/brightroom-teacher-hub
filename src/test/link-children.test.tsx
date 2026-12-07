import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { LinkChildPanel } from "@/components/account/link-child-panel";
import { LinkCodePanel } from "@/components/school/link-code-panel";
import {
  linkErrorMessage,
  linkResultMessage,
  looksLikeLinkCode,
  normalizeLinkCode,
} from "@/domain/link-codes";

const api = vi.hoisted(() => ({
  issueLinkCode: vi.fn(),
  openLinkCode: vi.fn(),
  revokeLinkCode: vi.fn(),
  linkChildWithCode: vi.fn(),
}));
vi.mock("@/lib/link-codes", () => api);

function renderWith(node: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}>{node}</QueryClientProvider>);
}

const change = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });

beforeEach(() => vi.clearAllMocks());

describe("link code rules", () => {
  it("accepts codes however they're typed", () => {
    expect(normalizeLinkCode("grnr tj26")).toBe("GRNR-TJ26");
    expect(normalizeLinkCode(" GRNR-TJ26 ")).toBe("GRNR-TJ26");
    expect(looksLikeLinkCode("grnrtj26")).toBe(true);
    expect(looksLikeLinkCode("GRNR-TJ2")).toBe(false);
  });

  it("explains each result in plain words", () => {
    expect(linkResultMessage("linked", "Ayanda", "Sunrise").text).toBe(
      "Ayanda at Sunrise is now linked to your account.",
    );
    expect(linkResultMessage("locked", null, null).ok).toBe(false);
    expect(linkResultMessage("invalid", null, null).text).toContain("14 days");
    expect(linkErrorMessage({ code: "LBR82" })).toContain("Confirm your email");
  });
});

describe("Link a child (parent)", () => {
  it("checks the code and relationship before sending", async () => {
    renderWith(<LinkChildPanel />);
    fireEvent.click(screen.getByRole("button", { name: "Link child" }));
    expect(await screen.findByText(/Enter the 8-character code/)).toBeInTheDocument();
    change(screen.getByLabelText(/Link code/), "grnr tj26");
    fireEvent.click(screen.getByRole("button", { name: "Link child" }));
    expect(await screen.findByText(/Choose how you're related/)).toBeInTheDocument();
    expect(api.linkChildWithCode).not.toHaveBeenCalled();
  });

  it("links the child and says so", async () => {
    api.linkChildWithCode.mockResolvedValue({
      status: "linked",
      learnerFirstName: "Thando",
      institutionName: "Greenridge",
    });
    renderWith(<LinkChildPanel />);
    change(screen.getByLabelText(/Link code/), "grnr tj26");
    change(screen.getByLabelText(/You are the child's/), "guardian");
    fireEvent.click(screen.getByRole("button", { name: "Link child" }));
    expect(
      await screen.findByText("Thando at Greenridge is now linked to your account."),
    ).toBeInTheDocument();
    expect(api.linkChildWithCode).toHaveBeenCalledWith("GRNR-TJ26", "guardian");
  });

  it("shows a code that didn't work", async () => {
    api.linkChildWithCode.mockResolvedValue({
      status: "invalid",
      learnerFirstName: null,
      institutionName: null,
    });
    renderWith(<LinkChildPanel />);
    change(screen.getByLabelText(/Link code/), "AAAA-BBBB");
    change(screen.getByLabelText(/You are the child's/), "mother");
    fireEvent.click(screen.getByRole("button", { name: "Link child" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("That code didn't work");
  });
});

describe("Parent link code (school)", () => {
  const panel = () => (
    <LinkCodePanel
      learnerId="l1"
      learnerName="Thando"
      institutionId="s1"
      schoolName="Greenridge Learning Centre"
      onChanged={() => Promise.resolve()}
    />
  );

  it("makes a code and shows it once, with instructions", async () => {
    api.openLinkCode.mockResolvedValue(null);
    api.issueLinkCode.mockResolvedValue({ code: "GRNR-TJ26", expiresAt: "2026-12-12T08:00:00Z" });
    renderWith(panel());
    fireEvent.click(await screen.findByRole("button", { name: "Make a link code" }));
    const slip = await screen.findByRole("status", { name: "New link code" });
    expect(within(slip).getByText("GRNR-TJ26")).toBeInTheDocument();
    expect(within(slip).getByText(/Enter this code/)).toBeInTheDocument();
    fireEvent.click(within(slip).getByRole("button", { name: "Done" }));
    await waitFor(() => expect(screen.queryByText("GRNR-TJ26")).not.toBeInTheDocument());
  });

  it("says when a code is open and can cancel it", async () => {
    api.openLinkCode.mockResolvedValue({
      id: "c1",
      createdAt: "2026-11-20T08:00:00Z",
      expiresAt: "2026-12-04T08:00:00Z",
    });
    api.revokeLinkCode.mockResolvedValue(true);
    renderWith(panel());
    expect(await screen.findByText(/is open until/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancel the open code" }));
    await waitFor(() => expect(api.revokeLinkCode).toHaveBeenCalledWith("c1"));
  });
});
