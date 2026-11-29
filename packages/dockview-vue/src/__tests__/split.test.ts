import { mount } from "@vue/test-utils"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { defineComponent, h, nextTick, onMounted, ref } from "vue"
import { AffinoSplitView, type SplitPaneDescriptor } from "../split.js"

const originalRect = HTMLElement.prototype.getBoundingClientRect
const originalCapture = HTMLElement.prototype.setPointerCapture
const originalHasCapture = HTMLElement.prototype.hasPointerCapture
const originalRelease = HTMLElement.prototype.releasePointerCapture
let width = 800
let height = 600

function pointer(type: string, pointerId: number, x: number, y: number): PointerEvent {
  const event = new Event(type, { bubbles: true, cancelable: true }) as PointerEvent
  Object.assign(event, { pointerId, clientX: x, clientY: y, button: 0 })
  return event
}
function panes(): readonly SplitPaneDescriptor[] {
  return [
    { id: "fixed", size: { mode: "fixed", value: 200, min: 100, max: 300 } },
    { id: "flex", size: { mode: "flex", value: 1, min: 120, max: 800 } },
  ]
}

beforeEach(() => {
  width = 800; height = 600
  HTMLElement.prototype.getBoundingClientRect = function () { return { x: 0, y: 0, left: 0, top: 0, right: width, bottom: height, width, height, toJSON() {} } }
  HTMLElement.prototype.setPointerCapture = vi.fn()
  HTMLElement.prototype.hasPointerCapture = vi.fn(() => true)
  HTMLElement.prototype.releasePointerCapture = vi.fn()
})
afterEach(() => {
  HTMLElement.prototype.getBoundingClientRect = originalRect
  HTMLElement.prototype.setPointerCapture = originalCapture
  HTMLElement.prototype.hasPointerCapture = originalHasCapture
  HTMLElement.prototype.releasePointerCapture = originalRelease
})

describe("AffinoSplitView", () => {
  it("renders a Core-backed horizontal separator and commits once after preview", async () => {
    const wrapper = mount(AffinoSplitView, { props: { axis: "x", panes: panes() } })
    await nextTick()
    const handle = wrapper.get('[role="separator"]')
    expect(handle.attributes("aria-orientation")).toBe("vertical")
    expect(handle.attributes("aria-valuenow")).toBe("200")
    const root = wrapper.vm.$.exposed as { engine: { getSnapshot: () => { layout: { root: { sizes: Array<{ value: number }> } } } } }
    const before = root.engine.getSnapshot().layout.root.sizes[0]?.value
    handle.element.dispatchEvent(pointer("pointerdown", 1, 200, 10))
    handle.element.dispatchEvent(pointer("pointermove", 1, 250, 10))
    await nextTick()
    expect(wrapper.emitted("layout-change")).toBeUndefined()
    expect(root.engine.getSnapshot().layout.root.sizes[0]?.value).toBe(before)
    expect(wrapper.find('[data-pane-id="fixed"]').attributes("style")).toContain("250px")
    handle.element.dispatchEvent(pointer("pointerup", 1, 250, 10))
    await nextTick()
    expect(wrapper.emitted("layout-change")).toHaveLength(1)
    expect(root.engine.getSnapshot().layout.root.sizes[0]?.value).toBe(250)
    wrapper.unmount()
  })

  it("supports vertical pointer resizing and clamps at configured maxima", async () => {
    const wrapper = mount(AffinoSplitView, { props: { axis: "y", panes: panes() } })
    await nextTick()
    const handle = wrapper.get('[role="separator"]')
    expect(handle.attributes("aria-orientation")).toBe("horizontal")
    handle.element.dispatchEvent(pointer("pointerdown", 2, 10, 200))
    handle.element.dispatchEvent(pointer("pointermove", 2, 500, 800))
    await nextTick()
    expect(wrapper.find('[data-pane-id="fixed"]').attributes("style")).toContain("300px")
    handle.element.dispatchEvent(pointer("pointerup", 2, 500, 800))
    await nextTick()
    expect(wrapper.emitted("layout-change")).toHaveLength(1)
    wrapper.unmount()
  })

  it.each(["Escape", "pointercancel"] as const)("cancels without commit on %s", async cancellation => {
    const wrapper = mount(AffinoSplitView, { props: { axis: "x", panes: panes() } })
    await nextTick()
    const handle = wrapper.get('[role="separator"]')
    handle.element.dispatchEvent(pointer("pointerdown", 3, 200, 5))
    handle.element.dispatchEvent(pointer("pointermove", 3, 240, 5))
    await nextTick()
    if (cancellation === "Escape") handle.element.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }))
    else handle.element.dispatchEvent(pointer("pointercancel", 3, 240, 5))
    await nextTick()
    expect(wrapper.emitted("layout-change")).toBeUndefined()
    expect(wrapper.find('[data-pane-id="fixed"]').attributes("style")).toContain("200px")
    expect(document.body.style.userSelect).toBe("")
    wrapper.unmount()
  })

  it("supports keyboard increments, accelerated increments, and disabled handles", async () => {
    const wrapper = mount(AffinoSplitView, { props: { axis: "x", panes: panes() } })
    await nextTick()
    const handle = wrapper.get('[role="separator"]')
    await handle.trigger("keydown", { key: "ArrowRight" })
    expect(wrapper.find('[data-pane-id="fixed"]').attributes("style")).toContain("210px")
    await handle.trigger("keydown", { key: "ArrowRight", shiftKey: true })
    expect(wrapper.find('[data-pane-id="fixed"]').attributes("style")).toContain("260px")
    wrapper.unmount()

    const disabled = mount(AffinoSplitView, { props: { axis: "x", panes: [{ ...panes()[0]!, size: { ...panes()[0]!.size!, resizable: false } }, panes()[1]!] } })
    await nextTick()
    const disabledHandle = disabled.get('[role="separator"]')
    expect(disabledHandle.attributes("aria-disabled")).toBe("true")
    expect(disabledHandle.attributes("tabindex")).toBe("-1")
    disabledHandle.element.dispatchEvent(pointer("pointerdown", 4, 200, 5))
    disabledHandle.element.dispatchEvent(pointer("pointermove", 4, 230, 5))
    await nextTick()
    expect(disabled.emitted("layout-change")).toBeUndefined()
    disabled.unmount()
  })

  it("cascades SplitView resizing through preceding siblings for pointer and keyboard", async () => {
    width = 1280
    const panes: SplitPaneDescriptor[] = [
      { id: "explorer", size: { mode: "fixed", value: 280, min: 200 } },
      { id: "editor", size: { mode: "flex", value: 1, min: 200 } },
      { id: "tools", size: { mode: "fixed", value: 300, min: 200 } },
    ]
    const wrapper = mount(AffinoSplitView, { props: { axis: "x", panes, splitterSize: 5 } })
    await nextTick()
    const currentWidths = () => panes.map(pane => Number(wrapper.get(`[data-pane-id="${pane.id}"]`).attributes("style").match(/0 0 ([\d.]+)px/)?.[1]))
    const handle = wrapper.get('[data-splitter-index="1"]')
    handle.element.dispatchEvent(pointer("pointerdown", 61, 970, 10))
    handle.element.dispatchEvent(pointer("pointermove", 61, 400, 10))
    await nextTick()
    expect(currentWidths()).toEqual([200, 200, 870])
    expect(wrapper.emitted("layout-change")).toBeUndefined()
    handle.element.dispatchEvent(pointer("pointerup", 61, 400, 10))
    await nextTick()
    expect(currentWidths()).toEqual([200, 200, 870])

    const exposed = wrapper.vm.$.exposed as { engine: { reset(): { status: string } } }
    exposed.engine.reset(); await nextTick()
    const keyboardHandle = wrapper.get('[data-splitter-index="1"]')
    for (let index = 0; index < 57; index++) await keyboardHandle.trigger("keydown", { key: "ArrowLeft" })
    expect(currentWidths()).toEqual([200, 200, 870])
    expect(wrapper.emitted("layout-change")).toHaveLength(58)
    wrapper.unmount()
  })

  it("cleans pointer capture state and selection lock when disposed mid-gesture", async () => {
    const wrapper = mount(AffinoSplitView, { props: { axis: "x", panes: panes() } })
    await nextTick()
    const handle = wrapper.get('[role="separator"]')
    handle.element.dispatchEvent(pointer("pointerdown", 5, 200, 5))
    expect(document.body.style.userSelect).toBe("none")
    wrapper.unmount()
    expect(document.body.style.userSelect).toBe("")
    expect(HTMLElement.prototype.releasePointerCapture).toHaveBeenCalled()
  })

  it("keeps preferred dimensions stable when the observed container changes", async () => {
    const wrapper = mount(AffinoSplitView, { props: { axis: "x", panes: panes() } })
    await nextTick()
    width = 1000
    window.dispatchEvent(new Event("resize"))
    await nextTick()
    expect(wrapper.find('[data-pane-id="fixed"]').attributes("style")).toContain("200px")
    expect(wrapper.emitted("layout-change")).toBeUndefined()
    wrapper.unmount()
  })

  it("preserves stateful nested panel identity and unsaved values during resize", async () => {
    const mounted = vi.fn()
    const StatefulPanel = defineComponent({ setup() { const draft = ref("unsaved"); onMounted(mounted); return () => h("input", { value: draft.value, onInput: (event: Event) => { draft.value = (event.target as HTMLInputElement).value } }) } })
    const InnerWorkspace = defineComponent({ setup() { onMounted(mounted); return () => h(AffinoSplitView, { axis: "y", panes: [{ id: "inner-a", size: { mode: "fixed", value: 120 }, content: h(StatefulPanel) }, { id: "inner-b", size: { mode: "flex", value: 1 }, content: h("div", "Nested panel") }] }) } })
    const wrapper = mount(AffinoSplitView, { props: { axis: "x", panes: [{ id: "outer-a", size: { mode: "fixed", value: 200, min: 100, max: 300 }, content: h(InnerWorkspace) }, { id: "outer-b", size: { mode: "flex", value: 1 } }] } })
    await nextTick()
    const input = wrapper.get("input")
    await input.setValue("edited while resized")
    const nestedRoot = wrapper.get(".affino-split-view.is-y").element
    const handle = wrapper.find('[data-splitter-index="0"]')
    handle.element.dispatchEvent(pointer("pointerdown", 9, 200, 20))
    handle.element.dispatchEvent(pointer("pointermove", 9, 225, 20))
    handle.element.dispatchEvent(pointer("pointerup", 9, 225, 20))
    await nextTick()
    expect(wrapper.get("input").element).toBe(input.element)
    expect((wrapper.get("input").element as HTMLInputElement).value).toBe("edited while resized")
    expect(wrapper.get(".affino-split-view.is-y").element).toBe(nestedRoot)
    expect(mounted).toHaveBeenCalledTimes(2)
    wrapper.unmount()
  })
})
