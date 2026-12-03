// @vitest-environment happy-dom
/**
 * The workspace's link pages list: each row names the page, and under the
 * name the title visitors see when the two differ, so a name and a title
 * that drifted apart show without opening every page.
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getMessages } from "@quill/shared";
import { ToastProvider } from "@/components/toast";
import type { LinkPagesListView } from "@/lib/admin-api";
import { LinkPagesList } from "./link-pages-list";

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    refresh: vi.fn(),
    push: vi.fn(),
    replace: vi.fn(),
    prefetch: vi.fn(),
  }),
}));
vi.mock("./actions", () => ({
  createPageAction: vi.fn(),
  deletePageAction: vi.fn(),
  duplicatePageAction: vi.fn(),
  makeDefaultPageAction: vi.fn(),
  setPagePublishedAction: vi.fn(),
}));

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const messages = getMessages("es").admin;

type Row = LinkPagesListView["pages"][number];
const row = (over: Partial<Row>): Row => ({
  id: "p1",
  slug: "links",
  name: "Links",
  title: null,
  isDefault: false,
  live: true,
  buttons: 2,
  createdAt: 1,
  updatedAt: 1,
  publicUrl: null,
  ...over,
});

let root: Root | undefined;
let host: HTMLDivElement | undefined;

afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  host?.remove();
  root = undefined;
});

async function mount(pages: Row[]) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(
      <ToastProvider>
        <LinkPagesList
          initial={{ accountCode: "acme", max: 20, pages }}
          m={messages.linkPages}
          qr={messages.linkPage}
          locale="es"
          timeZone="UTC"
        />
      </ToastProvider>,
    );
  });
}

describe("LinkPagesList, name and title", () => {
  it("shows the title visitors see under the name when the two differ", async () => {
    await mount([
      row({ id: "p1", name: "QA-R Links", title: "QA-R Links Titulo" }),
    ]);
    const title = host!.querySelector('[data-testid="link-pages-title"]')!;
    expect(title.textContent).toBe(
      messages.linkPages.visitorTitle.replace("{title}", "QA-R Links Titulo"),
    );
    expect(title.getAttribute("title")).toBe("QA-R Links Titulo");
    expect(
      host!.querySelector('[data-testid="link-pages-name"]')!.textContent,
    ).toBe("QA-R Links");
  });

  it("shows no title line when it is blank or the same as the name shown", async () => {
    await mount([
      row({ id: "p1", name: "Expo", title: "Expo" }),
      row({ id: "p2", slug: "b", name: "Feria", title: null }),
      row({ id: "p3", slug: "c", name: "  Expo 2  ", title: "Expo 2" }),
      // No name: the row shows the default name, and the title is still different.
      row({
        id: "p4",
        slug: "d",
        name: "",
        title: messages.linkPages.defaultName,
        isDefault: true,
      }),
    ]);
    expect(
      host!.querySelectorAll('[data-testid="link-pages-row"]'),
    ).toHaveLength(4);
    expect(host!.querySelector('[data-testid="link-pages-title"]')).toBeNull();
  });
});
