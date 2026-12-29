// @vitest-environment jsdom
import "@angular/compiler";
import { TestBed } from "@angular/core/testing";
import { describe, expect, it, vi } from "vitest";

import { BaseIconComponent } from "./base-icon.component";

async function render(name: string) {
  TestBed.resetTestingModule();
  TestBed.overrideComponent(BaseIconComponent, { set: { styleUrl: undefined } });
  const fixture = TestBed.createComponent(BaseIconComponent);
  const el = fixture.nativeElement as HTMLElement;
  const show = async (next: string) => {
    fixture.componentRef.setInput("name", next);
    fixture.detectChanges();
    // Until the chunk of the icons is there and the name is looked up.
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(el.querySelector("svg") !== null || el.classList.contains("text")).toBe(true);
    });
  };
  await show(name);
  return { el, show, svg: () => el.querySelectorAll("svg") };
}

describe("BaseIconComponent", () => {
  it.each(["arrow-right", "lucide-arrow-right", "arrow-down-0-1", "home", "grid-2x2"])(
    "shows the icon %s with its name as accessible name and tooltip",
    async (name) => {
      const { el, svg } = await render(name);
      expect(svg()).toHaveLength(1);
      expect(el.getAttribute("role")).toBe("img");
      expect(el.getAttribute("aria-label")).toBe(name);
      expect(el.getAttribute("title")).toBe(name);
      expect(el.textContent!.trim()).toBe("");
    },
  );

  it("draws it as large as the text and in its color, hidden from a screen reader", async () => {
    const { svg } = await render("star");
    const drawn = svg()[0]!;
    expect(drawn.getAttribute("width")).toBe("1em");
    expect(drawn.getAttribute("height")).toBe("1em");
    expect(drawn.getAttribute("stroke")).toBe("currentColor");
    expect(drawn.getAttribute("aria-hidden")).toBe("true");
    expect(drawn.querySelector("path")).not.toBeNull();
  });

  it.each([
    "no-such-icon",
    "lucide-",
    "constructor",
    "__proto__",
    "ArrowRight",
    "../star",
    "<b>x</b>",
    "lucide-lucide-star",
  ])("shows the unknown name %s as text", async (name) => {
    const { el, svg } = await render(name);
    expect(svg()).toHaveLength(0);
    expect(el.textContent!.trim()).toBe(name);
    expect(el.children).toHaveLength(0);
    expect(el.getAttribute("role")).toBeNull();
    expect(el.getAttribute("aria-label")).toBeNull();
    expect(el.getAttribute("title")).toBeNull();
  });

  it("follows a new name: one icon, or the text alone", async () => {
    const { el, show, svg } = await render("star");
    const first = svg()[0]!.innerHTML;

    await show("plus");
    await vi.waitFor(() => expect(svg()[0]?.innerHTML).not.toBe(first));
    expect(svg()).toHaveLength(1);
    expect(el.getAttribute("aria-label")).toBe("plus");

    await show("nothing-here");
    expect(svg()).toHaveLength(0);
    expect(el.textContent!.trim()).toBe("nothing-here");
  });

  it("shows the name when the icons cannot be loaded", async () => {
    vi.resetModules();
    vi.doMock("lucide", () => {
      throw new Error("chunk not found");
    });
    try {
      const { el, svg } = await render("star");
      expect(svg()).toHaveLength(0);
      expect(el.textContent!.trim()).toBe("star");
    } finally {
      vi.doUnmock("lucide");
    }
  });
});
