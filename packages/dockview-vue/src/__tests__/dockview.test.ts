import { mount } from "@vue/test-utils"
import { defineComponent, h, nextTick, onMounted, onUnmounted, ref } from "vue"
import { describe, expect, it, vi } from "vitest"
import { createDockviewEngine } from "@affino/dockview-core"
import { AffinoDockview } from "../dockview.js"

describe("AffinoDockview", () => {
  it("keeps the default header, hides it without shrinking panel content, and reacts without remounting panels", async () => {
    const mounted = vi.fn(), unmounted = vi.fn()
    const Panel = defineComponent({ setup() { onMounted(mounted); onUnmounted(unmounted); return () => h("div", "stable panel") } })
    const engine = createDockviewEngine({ panels: [{ id: "a" }], layout: { version: 1, root: { id: "group", type: "tabs", panelIds: ["a"], activePanelId: "a" } } })
    const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ x: 0, y: 0, left: 0, top: 0, right: 640, bottom: 360, width: 640, height: 360, toJSON: () => ({}) } as DOMRect)
    const wrapper = mount(AffinoDockview, { attachTo: document.body, props: { engine, panels: { a: Panel } } })
    const host = wrapper.get('.affino-dock-panel-host[data-panel-id="a"]'), content = host.element.firstElementChild
    expect(wrapper.get(".affino-dock-tab-header").exists()).toBe(true)
    expect(wrapper.get('[role="tab"]').attributes("aria-selected")).toBe("true")
    await wrapper.setProps({ showGroupHeaders: false })
    await nextTick()
    expect(wrapper.find(".affino-dock-tab-header").exists()).toBe(false)
    expect(wrapper.find('[role="tab"]').exists()).toBe(false)
    const hiddenHost = wrapper.get('.affino-dock-panel-host[data-panel-id="a"]')
    expect(hiddenHost.element.style.top).toBe("0px")
    expect(hiddenHost.element.style.height).toBe("360px")
    expect(hiddenHost.element.firstElementChild).toBe(content)
    await wrapper.setProps({ showGroupHeaders: true })
    await nextTick()
    expect(wrapper.find(".affino-dock-tab-header").exists()).toBe(true)
    expect(wrapper.get('.affino-dock-panel-host[data-panel-id="a"]').element.firstElementChild).toBe(content)
    expect(mounted).toHaveBeenCalledTimes(1)
    expect(unmounted).not.toHaveBeenCalled()
    wrapper.unmount(); engine.dispose(); rect.mockRestore()
    expect(unmounted).toHaveBeenCalledTimes(1)
  })

  it("renders custom group headers with reactive tabs, accessible bindings, actions, and per-group visibility", async () => {
    const engine = createDockviewEngine({ panels: [{ id: "a", title: "Alpha" }, { id: "b", title: "Beta" }, { id: "c", title: "Gamma" }], layout: { version: 1, root: { id: "root", type: "split", axis: "x", children: [{ id: "group", type: "tabs", panelIds: ["a", "b"], activePanelId: "a" }, { id: "other", type: "tabs", panelIds: ["c"], activePanelId: "c" }], sizes: [{ mode: "flex", value: 1 }, { mode: "flex", value: 1 }] } } })
    const wrapper = mount(AffinoDockview, { props: { engine, panels: { a: defineComponent({ render: () => h("div", "A") }), b: defineComponent({ render: () => h("div", "B") }), c: defineComponent({ render: () => h("div", "C") }) }, showGroupHeaders: true }, slots: {
      headerActions: () => h("span", { "data-testid": "legacy-actions" }),
      groupHeader: (header: import("../dockview.js").DockviewGroupHeaderProps) => h("header", { "data-custom-header": header.groupId }, [
        h("div", { ...header.tablistProps }, header.tabs.map(tab => h("button", { ...tab.bindings, key: tab.panelId }, tab.title))),
        h("output", { "data-active-panel": "" }, header.activePanelId ?? "none"),
        h("button", { "aria-label": "Custom collapse", onClick: () => header.actions.collapse(0) }, "Collapse"),
        h("button", { "aria-label": "Custom expand", onClick: () => header.actions.expand() }, "Expand"),
        h("button", { "aria-label": "Custom maximize", onClick: () => header.actions.maximize() }, "Maximize"),
        h("button", { "aria-label": "Custom restore", onClick: () => header.actions.restore() }, "Restore"),
        h("button", { "aria-label": "Custom close", onClick: () => header.tabs[0]?.close() }, "Close"),
      ]),
    } })
    expect(wrapper.get('[data-custom-header="group"]').exists()).toBe(true)
    expect(wrapper.find(".affino-dock-tabs").exists()).toBe(false)
    expect(wrapper.find('[data-testid="legacy-actions"]').exists()).toBe(false)
    const tabs = wrapper.findAll('[data-custom-header="group"] [role="tab"]')
    expect(tabs.map(tab => tab.attributes("aria-label"))).toEqual(["Alpha", "Beta"])
    expect(tabs[0]!.attributes("tabindex")).toBe("0")
    expect(tabs[1]!.attributes("tabindex")).toBe("-1")
    await tabs[0]!.trigger("keydown", { key: "ArrowRight" })
    await nextTick()
    expect(wrapper.get("output").text()).toBe("b")
    expect(wrapper.get('[data-panel-id="b"][role="tab"]').attributes("tabindex")).toBe("0")
    await wrapper.get('[aria-label="Custom collapse"]').trigger("click")
    expect(engine.getSnapshot().collapsedRegions).toEqual([{ nodeId: "group", size: 0 }])
    await wrapper.get('[aria-label="Custom expand"]').trigger("click")
    expect(engine.getSnapshot().collapsedRegions).toEqual([])
    await wrapper.get('[aria-label="Custom maximize"]').trigger("click")
    expect(engine.getSnapshot().maximizedGroupId).toBe("group")
    await wrapper.get('[aria-label="Custom restore"]').trigger("click")
    expect(engine.getSnapshot().maximizedGroupId).toBeNull()
    await wrapper.get('[aria-label="Custom close"]').trigger("click")
    expect(engine.getPanelLocation("a")).toBeNull()
    await wrapper.setProps({ showGroupHeaders: false })
    await nextTick()
    expect(wrapper.find('[data-custom-header="group"]').exists()).toBe(false)
    await wrapper.setProps({ showGroupHeaders: true })
    await nextTick()
    expect(wrapper.find('[data-custom-header="group"]').exists()).toBe(true)
    wrapper.unmount(); engine.dispose()
  })

  it("keeps Dockview splitter resizing active with headerless full-height panel hosts", async () => {
    const engine = createDockviewEngine({ panels: [{ id: "a" }, { id: "b" }], layout: { version: 1, root: { id: "root", type: "split", axis: "x", children: [{ id: "left", type: "tabs", panelIds: ["a"], activePanelId: "a" }, { id: "right", type: "tabs", panelIds: ["b"], activePanelId: "b" }], sizes: [{ mode: "fixed", value: 200 }, { mode: "flex", value: 1 }] } } })
    const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ x: 0, y: 0, left: 0, top: 0, right: 640, bottom: 360, width: 640, height: 360, toJSON: () => ({}) } as DOMRect)
    const wrapper = mount(AffinoDockview, { attachTo: document.body, props: { engine, panels: { a: defineComponent({ render: () => h("div", "A") }), b: defineComponent({ render: () => h("div", "B") }) }, showGroupHeaders: false } })
    const host = wrapper.get('.affino-dock-panel-host[data-panel-id="a"]'), child = host.element.firstElementChild
    await nextTick()
    expect(host.element.style.top).toBe("0px")
    expect(host.element.style.height).toBe("360px")
    const before = engine.getSnapshot().layout.root
    await wrapper.get('[role="separator"]').trigger("keydown", { key: "ArrowRight" })
    await nextTick()
    expect(engine.getSnapshot().layout.root).not.toBe(before)
    expect(wrapper.get('.affino-dock-panel-host[data-panel-id="a"]').element.firstElementChild).toBe(child)
    wrapper.unmount(); engine.dispose(); rect.mockRestore()
  })

  it("uses cascade allocations for splitter preview, commit, and keyboard resize", async () => {
    const groups = ["explorer", "editor", "tools"].map(id => ({ id, type: "tabs" as const, panelIds: [id], activePanelId: id }))
    const engine = createDockviewEngine({ panels: [{ id: "explorer", minWidth: 200 }, { id: "editor", minWidth: 200 }, { id: "tools", minWidth: 200 }], layout: { version: 1, root: { id: "root", type: "split", axis: "x", children: groups, sizes: [{ mode: "fixed", value: 280, min: 200 }, { mode: "flex", value: 1, min: 200 }, { mode: "fixed", value: 300, min: 200 }] } } })
    const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ x: 0, y: 0, left: 0, top: 0, right: 1280, bottom: 800, width: 1280, height: 800, toJSON: () => ({}) } as DOMRect)
    const panel = defineComponent({ render: () => h("div") })
    const wrapper = mount(AffinoDockview, { attachTo: document.body, props: { engine, panels: { explorer: panel, editor: panel, tools: panel } } })
    const firstSplitter = wrapper.get('[data-splitter-index="0"]')
    firstSplitter.element.dispatchEvent(pointer("pointerdown", 41, 280, 20))
    firstSplitter.element.dispatchEvent(pointer("pointermove", 41, 900, 20))
    await nextTick()
    const preview = () => ["explorer", "editor", "tools"].map(id => Number(wrapper.get(`.affino-dock-panel-host[data-panel-id="${id}"]`).element.style.width.replace("px", "")))
    expect(preview()).toEqual([870, 200, 200])
    expect(engine.getResolvedLayout({ x: 0, y: 0, width: 1280, height: 800 }, 5)[0]?.children?.map(node => node.rect.width)).not.toEqual([870, 200, 200])
    firstSplitter.element.dispatchEvent(pointer("pointerup", 41, 900, 20))
    await nextTick()
    const committed = engine.getResolvedLayout({ x: 0, y: 0, width: 1280, height: 800 }, 5)[0]?.children?.map(node => node.rect.width)
    expect(committed).toEqual([870, 200, 200])
    const saved = JSON.stringify({ version: 1, root: { id: "root", type: "split", axis: "x", children: groups, sizes: [{ mode: "fixed", value: 280, min: 200 }, { mode: "flex", value: 1, min: 200 }, { mode: "fixed", value: 300, min: 200 }] } })
    engine.restore(saved)
    await nextTick()
    const keyboardSplitter = wrapper.get('[data-splitter-index="0"]')
    for (let i = 0; i < 59; i++) await keyboardSplitter.trigger("keydown", { key: "ArrowRight" })
    expect(engine.getResolvedLayout({ x: 0, y: 0, width: 1280, height: 800 }, 5)[0]?.children?.map(node => node.rect.width)).toEqual(committed)
    wrapper.unmount(); engine.dispose(); rect.mockRestore()
  })

  it("cascades Editor and Inspector boundary movement back through Explorer", async () => {
    const mounted = vi.fn(), unmounted = vi.fn()
    const panel = defineComponent({ setup() { onMounted(mounted); onUnmounted(unmounted); return () => h("input", { value: "kept" }) } })
    const groups = ["explorer", "editor", "tools"].map(id => ({ id, type: "tabs" as const, panelIds: [id], activePanelId: id }))
    const engine = createDockviewEngine({ panels: groups.map(({ id }) => ({ id, minWidth: 200 })), layout: { version: 1, root: { id: "root", type: "split", axis: "x", children: groups, sizes: [{ mode: "fixed", value: 280, min: 200 }, { mode: "flex", value: 1, min: 200 }, { mode: "fixed", value: 300, min: 200 }] } } })
    const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ x: 0, y: 0, left: 0, top: 0, right: 1280, bottom: 800, width: 1280, height: 800, toJSON: () => ({}) } as DOMRect)
    const wrapper = mount(AffinoDockview, { attachTo: document.body, props: { engine, panels: { explorer: panel, editor: panel, tools: panel } } })
    const widths = () => ["explorer", "editor", "tools"].map(id => Number(wrapper.get(`.affino-dock-panel-host[data-panel-id="${id}"]`).element.style.width.replace("px", "")))
    const handle = wrapper.get('[data-splitter-index="1"]')
    const before = engine.getSnapshot()
    handle.element.dispatchEvent(pointer("pointerdown", 42, 970, 20))
    handle.element.dispatchEvent(pointer("pointermove", 42, 400, 20))
    await nextTick()
    expect(widths()).toEqual([200, 200, 870])
    expect(engine.getSnapshot()).toBe(before)
    handle.element.dispatchEvent(pointer("pointerup", 42, 400, 20))
    await nextTick()
    expect(engine.getResolvedLayout({ x: 0, y: 0, width: 1280, height: 800 }, 5)[0]?.children?.map(node => node.rect.width)).toEqual([200, 200, 870])

    engine.reset(); await nextTick()
    const keyboardHandle = wrapper.get('[data-splitter-index="1"]')
    for (let index = 0; index < 57; index++) await keyboardHandle.trigger("keydown", { key: "ArrowLeft" })
    expect(widths()).toEqual([200, 200, 870])
    expect(mounted).toHaveBeenCalledTimes(3)
    expect(unmounted).not.toHaveBeenCalled()
    wrapper.unmount(); engine.dispose(); rect.mockRestore()
  })

  it("uses serialized group showHeader values over the global default", () => {
    const engine = createDockviewEngine({ panels: [{ id: "a" }, { id: "b" }], layout: { version: 1, root: { id: "root", type: "split", axis: "x", children: [{ id: "left", type: "tabs", panelIds: ["a"], activePanelId: "a", showHeader: false }, { id: "right", type: "tabs", panelIds: ["b"], activePanelId: "b", showHeader: true }], sizes: [{ mode: "flex", value: 1 }, { mode: "flex", value: 1 }] } } })
    const wrapper = mount(AffinoDockview, { props: { engine, panels: { a: defineComponent({ render: () => h("div", "A") }), b: defineComponent({ render: () => h("div", "B") }) }, showGroupHeaders: false } })
    expect(wrapper.find('[data-group-header="left"]').exists()).toBe(false)
    expect(wrapper.find('[data-group-header="right"]').exists()).toBe(true)
    wrapper.unmount(); engine.dispose()
  })

  it("preserves docking behavior when a custom group header binds the provided tab props", async () => {
    const engine = createDockviewEngine({
      panels: [{ id: "a" }, { id: "b" }],
      layout: { version: 1, root: { id: "root", type: "split", axis: "x", children: [{ id: "one", type: "tabs", panelIds: ["a"], activePanelId: "a" }, { id: "two", type: "tabs", panelIds: ["b"], activePanelId: "b" }], sizes: [{ mode: "flex", value: 1 }, { mode: "flex", value: 1 }] } },
    })
    const wrapper = mount(AffinoDockview, {
      props: { engine, panels: { a: defineComponent({ render: () => h("div", "A") }), b: defineComponent({ render: () => h("div", "B") }) } },
      slots: { groupHeader: (header: import("../dockview.js").DockviewGroupHeaderProps) => h("div", { class: "affino-dock-tabs", ...header.tablistProps }, header.tabs.map(tab => h("button", { ...tab.bindings, key: tab.panelId }, tab.title))) },
    })
    const target = wrapper.get('[data-dock-tab="b"]'), original = document.elementFromPoint
    Object.defineProperty(document, "elementFromPoint", { configurable: true, value: () => target.element })
    wrapper.get('[data-dock-tab="a"]').element.dispatchEvent(pointer("pointerdown", 30, 20, 20))
    window.dispatchEvent(pointer("pointermove", 30, 40, 20))
    await nextTick()
    window.dispatchEvent(pointer("pointerup", 30, 40, 20))
    await nextTick()
    expect(engine.getPanelLocation("a")).toBe("two")
    expect(engine.getSnapshot().layout.root).toMatchObject({ type: "tabs", panelIds: expect.arrayContaining(["a", "b"]) })
    if (original) Object.defineProperty(document, "elementFromPoint", { configurable: true, value: original }); else delete (document as Partial<Document>).elementFromPoint
    wrapper.unmount(); engine.dispose()
  })

  it("supports lazy mounting, retained inactive state, overflow activation, and metadata updates", async () => {
    const mountedA = vi.fn(), mountedB = vi.fn()
    const PanelA = defineComponent({ setup() { onMounted(mountedA); return () => h("input", { value: "A" }) } })
    const PanelB = defineComponent({ setup() { onMounted(mountedB); return () => h("input", { value: "B" }) } })
    const engine = createDockviewEngine({ panels: [{ id: "a", title: "A" }, { id: "b", title: "Long title B" }], layout: { version: 1, root: { id: "group", type: "tabs", panelIds: ["a", "b"], activePanelId: "a" } } })
    const wrapper = mount(AffinoDockview, { props: { engine, panels: { a: PanelA, b: PanelB }, renderPolicies: { a: "lazy", b: "lazy" } } })
    expect(mountedA).toHaveBeenCalledTimes(1); expect(mountedB).not.toHaveBeenCalled()
    await wrapper.get('[aria-label="All tabs in group"]').setValue("b")
    await nextTick()
    expect(mountedB).toHaveBeenCalledTimes(1)
    engine.updatePanelMetadata("b", { title: "Renamed", dirty: true })
    await nextTick()
    expect(wrapper.get('[data-dock-tab="b"]').text()).toContain("Renamed")
    expect(wrapper.get('[aria-label="All tabs in group"] option:checked').text()).toBe("Renamed")
    engine.dispatch({ type: "activatePanel", panelId: "a" }); await nextTick()
    expect(mountedB).toHaveBeenCalledTimes(1)
    expect(wrapper.findAll(".affino-dock-panel-host")).toHaveLength(2)
    wrapper.unmount(); engine.dispose()
  })

  it("preserves mounted panel identity through collapse and maximize using public header actions", async () => {
    const mounted = vi.fn(), unmounted = vi.fn()
    const Stateful = defineComponent({ setup() { const local = ref("draft"); onMounted(mounted); onUnmounted(unmounted); return () => h("input", { value: local.value, onInput: (event: Event) => { local.value = (event.target as HTMLInputElement).value } }) } })
    const engine = createDockviewEngine({ panels: [{ id: "a" }, { id: "b" }], layout: { version: 1, root: { id: "root", type: "split", axis: "x", children: [{ id: "left", type: "tabs", panelIds: ["a"], activePanelId: "a" }, { id: "right", type: "tabs", panelIds: ["b"], activePanelId: "b" }], sizes: [{ mode: "fixed", value: 180 }, { mode: "flex", value: 1 }] } } })
    const wrapper = mount(AffinoDockview, { attachTo: document.body, props: { engine, panels: { a: Stateful, b: Stateful }, workspaceId: "presentation-test" } })
    const input = wrapper.get('[data-panel-id="a"] input')
    await input.setValue("unsaved")
    expect(mounted).toHaveBeenCalledTimes(2)
    await wrapper.get('[aria-label="Collapse region left"]').trigger("click")
    await nextTick(); await nextTick()
    expect(engine.getSnapshot().collapsedRegions).toEqual([{ nodeId: "left", size: 28 }])
    expect(document.activeElement).toBe(wrapper.get('[aria-label="Expand region left"]').element)
    expect(wrapper.get('[data-panel-id="a"] input').element).toBe(input.element)
    await wrapper.get('[aria-label="Maximize group right"]').trigger("click")
    await nextTick(); await nextTick()
    expect(engine.getSnapshot().maximizedGroupId).toBe("right")
    expect(document.activeElement).toBe(wrapper.get('[aria-label="Restore workspace presentation"]').element)
    expect(wrapper.get('[data-panel-id="a"] input').element).toBe(input.element)
    expect((input.element as HTMLInputElement).value).toBe("unsaved")
    await wrapper.get('[aria-label="Restore workspace presentation"]').trigger("click")
    await wrapper.get('[aria-label="Expand region left"]').trigger("click")
    await nextTick(); await nextTick()
    expect(engine.getSnapshot().collapsedRegions).toEqual([])
    expect(document.activeElement).toBe(wrapper.get('[data-panel-id="a"][role="tab"]').element)
    expect(mounted).toHaveBeenCalledTimes(2)
    expect(unmounted).not.toHaveBeenCalled()
    wrapper.unmount(); engine.dispose()
    expect(unmounted).toHaveBeenCalledTimes(2)
  })

  it("exposes consumer-owned header actions with immutable presentation state", async () => {
    const engine = createDockviewEngine({ panels: [{ id: "a" }, { id: "b" }], layout: { version: 1, root: { id: "root", type: "split", axis: "x", children: [{ id: "left", type: "tabs", panelIds: ["a"], activePanelId: "a" }, { id: "right", type: "tabs", panelIds: ["b"], activePanelId: "b" }], sizes: [{ mode: "flex", value: 1 }, { mode: "flex", value: 1 }] } } })
    const wrapper = mount(AffinoDockview, { props: { engine, panels: { a: defineComponent({ render: () => h("div") }), b: defineComponent({ render: () => h("div") }) } }, slots: { headerActions: (actions: { groupId: string; collapse(size?: number): void }) => h("button", { "data-custom-group": actions.groupId, onClick: () => actions.collapse(0) }, "custom") } })
    await wrapper.get('[data-custom-group="left"]').trigger("click")
    await nextTick()
    expect(engine.getSnapshot().collapsedRegions).toEqual([{ nodeId: "left", size: 0 }])
    expect(Object.isFrozen(engine.getSnapshot())).toBe(true)
    wrapper.unmount(); engine.dispose()
  })

  it("keeps close confirmation app-owned and pinned to the requested panel", async () => {
    let finish!: (accepted: boolean) => void
    const engine = createDockviewEngine({ panels: [{ id: "a", title: "A" }, { id: "b", title: "B" }], layout: { version: 1, root: { id: "group", type: "tabs", panelIds: ["a", "b"], activePanelId: "a" } } })
    const wrapper = mount(AffinoDockview, { props: { engine, panels: { a: defineComponent({ render: () => h("input") }), b: defineComponent({ render: () => h("div", "B") }) }, beforeClose: () => new Promise<boolean>(resolve => { finish = resolve }) } })
    await wrapper.get('[aria-label="Close A"]').trigger("click")
    expect(engine.getPanelLocation("a")).toBe("group")
    finish(false); await new Promise(resolve => setTimeout(resolve, 0)); await nextTick()
    expect(engine.getPanelLocation("a")).toBe("group")
    await wrapper.get('[aria-label="Close A"]').trigger("click")
    engine.dispatch({ type: "activatePanel", panelId: "b" })
    finish(true); await new Promise(resolve => setTimeout(resolve, 0)); await nextTick()
    expect(engine.getPanelLocation("a")).toBeNull()
    expect(engine.getPanelLocation("b")).toBe("group")
    wrapper.unmount(); engine.dispose()
  })

  it("invalidates a pending close when the original panel is closed and reopened", async () => {
    let finish!: (accepted: boolean) => void
    const engine = createDockviewEngine({ panels: [{ id: "a" }, { id: "b" }], layout: { version: 1, root: { id: "group", type: "tabs", panelIds: ["a", "b"], activePanelId: "a" } } })
    const wrapper = mount(AffinoDockview, { props: { engine, panels: { a: defineComponent({ render: () => h("div", "A") }), b: defineComponent({ render: () => h("div", "B") }) }, beforeClose: () => new Promise<boolean>(resolve => { finish = resolve }) } })
    await wrapper.get('[aria-label="Close a"]').trigger("click")
    engine.dispatch({ type: "closePanel", panelId: "a" })
    engine.dispatch({ type: "openPanel", panelId: "a", groupId: "group" })
    finish(true); await new Promise(resolve => setTimeout(resolve, 0)); await nextTick()
    expect(engine.getPanelLocation("a")).toBe("group")
    expect(engine.getSnapshot().layout.root).toMatchObject({ type: "tabs", panelIds: ["b", "a"], activePanelId: "a" })
    wrapper.unmount(); engine.dispose()
  })

  it("renders tab groups and preserves a panel component when its group changes", async () => {
    const mounted = vi.fn()
    const PanelA = defineComponent({ setup() { const value = ref("unsaved"); onMounted(mounted); return () => h("input", { value: value.value, onInput: (event: Event) => { value.value = (event.target as HTMLInputElement).value } }) } })
    const PanelB = defineComponent({ render: () => h("div", "B") })
    const engine = createDockviewEngine({ panels: [{ id: "a" }, { id: "b" }], layout: { version: 1, root: { id: "root", type: "split", axis: "x", children: [{ id: "one", type: "tabs", panelIds: ["a"], activePanelId: "a" }, { id: "two", type: "tabs", panelIds: ["b"], activePanelId: "b" }], sizes: [{ mode: "flex", value: 1 }, { mode: "flex", value: 1 }] } } })
    const wrapper = mount(AffinoDockview, { props: { engine, panels: { a: PanelA, b: PanelB } } })
    expect(wrapper.findAll('[role="tab"]').length).toBe(2)
    const input = wrapper.get("input")
    await input.setValue("kept")
    engine.dispatch({ type: "dockPanel", panelId: "a", targetGroupId: "two", position: "center" })
    await wrapper.vm.$nextTick()
    expect(wrapper.get("input").element).toBe(input.element)
    expect((wrapper.get("input").element as HTMLInputElement).value).toBe("kept")
    expect(mounted).toHaveBeenCalledTimes(1)
    wrapper.unmount(); engine.dispose()
  })

  it("activates tabs on click and keeps pointer movement below threshold as a click", async () => {
    const engine = createDockviewEngine({ panels: [{ id: "a" }, { id: "b" }], layout: { version: 1, root: { id: "group", type: "tabs", panelIds: ["a", "b"], activePanelId: "a" } } })
    const wrapper = mount(AffinoDockview, { props: { engine, panels: { a: defineComponent({ render: () => h("div", "A") }), b: defineComponent({ render: () => h("div", "B") }) } } })
    const tab = wrapper.get('[data-dock-tab="b"]')
    tab.element.dispatchEvent(pointer("pointerdown", 1, 10, 10))
    window.dispatchEvent(pointer("pointermove", 1, 12, 11))
    window.dispatchEvent(pointer("pointerup", 1, 12, 11))
    await nextTick()
    expect(engine.getSnapshot().layout.root).toMatchObject({ type: "tabs", activePanelId: "a" })
    await tab.trigger("click")
    expect(engine.getSnapshot().layout.root).toMatchObject({ type: "tabs", activePanelId: "b" })
    wrapper.unmount(); engine.dispose()
  })

  it("previews and commits a directional pointer drop once while preserving panel identity", async () => {
    const mounted = vi.fn(), unmounted = vi.fn()
    const Stateful = defineComponent({ setup() { const value = ref("unsaved"); onMounted(mounted); onUnmounted(unmounted); return () => h("div", [h("input", { value: value.value, onInput: (event: Event) => { value.value = (event.target as HTMLInputElement).value } }), h("div", { class: "scroll-state", style: { overflow: "auto", height: "40px" } }, Array.from({ length: 10 }, (_, index) => h("p", { key: index }, `row ${index}`)))]) } })
    const engine = createDockviewEngine({ panels: [{ id: "a", title: "Stateful" }, { id: "b", title: "Other" }], layout: { version: 1, root: { id: "root", type: "split", axis: "x", children: [{ id: "one", type: "tabs", panelIds: ["a"], activePanelId: "a" }, { id: "two", type: "tabs", panelIds: ["b"], activePanelId: "b" }], sizes: [{ mode: "flex", value: 1 }, { mode: "flex", value: 1 }] } } })
    const wrapper = mount(AffinoDockview, { props: { engine, panels: { a: Stateful, b: defineComponent({ render: () => h("div", "B") }) } } })
    const input = wrapper.get('[data-panel-id="a"] input')
    await input.setValue("draft survives")
    const zone = wrapper.get('[data-group-id="two"] [data-dock-position="right"]')
    const originalElementFromPoint = document.elementFromPoint
    Object.defineProperty(document, "elementFromPoint", { configurable: true, value: () => zone.element })
    const tab = wrapper.get('[data-dock-tab="a"]')
    tab.element.dispatchEvent(pointer("pointerdown", 2, 20, 20))
    window.dispatchEvent(pointer("pointermove", 2, 100, 20))
    await nextTick()
    expect(engine.getPanelLocation("a")).toBe("one")
    expect(wrapper.find("[data-preview-group=\"a-group\"]").exists()).toBe(true)
    expect(wrapper.emitted("layout-change")).toBeUndefined()
    expect(wrapper.get(".affino-dock-zone.is-active").attributes("data-dock-position")).toBe("right")
    expect(wrapper.get(".affino-dock-drop-indicator.is-right.is-active").attributes("data-dock-available")).toBe("true")
    window.dispatchEvent(pointer("pointerup", 2, 100, 20))
    await nextTick()
    expect(engine.getPanelLocation("a")).toBe("a-group")
    expect(wrapper.find('[data-panel-id="a"] input').element).toBe(input.element)
    expect((wrapper.get('[data-panel-id="a"] input').element as HTMLInputElement).value).toBe("draft survives")
    expect(mounted).toHaveBeenCalledTimes(1)
    expect(unmounted).not.toHaveBeenCalled()
    if (originalElementFromPoint) Object.defineProperty(document, "elementFromPoint", { configurable: true, value: originalElementFromPoint }); else delete (document as Partial<Document>).elementFromPoint
    wrapper.unmount(); engine.dispose()
    expect(unmounted).toHaveBeenCalledTimes(1)
  })

  it("reorders a tab by center drop without losing its active state", async () => {
    const engine = createDockviewEngine({ panels: [{ id: "a" }, { id: "b" }], layout: { version: 1, root: { id: "group", type: "tabs", panelIds: ["a", "b"], activePanelId: "a" } } })
    const wrapper = mount(AffinoDockview, { props: { engine, panels: { a: defineComponent({ render: () => h("div", "A") }), b: defineComponent({ render: () => h("div", "B") }) } } })
    const target = wrapper.get('[data-dock-tab="b"]')
    const original = document.elementFromPoint
    Object.defineProperty(document, "elementFromPoint", { configurable: true, value: () => target.element })
    wrapper.get('[data-dock-tab="a"]').element.dispatchEvent(pointer("pointerdown", 3, 20, 20))
    window.dispatchEvent(pointer("pointermove", 3, 40, 20))
    await nextTick()
    expect(wrapper.find(".affino-dock-preview").exists()).toBe(false)
    expect(wrapper.get('.affino-dock-drop-indicator.is-center.is-active').attributes("data-dock-available")).toBe("true")
    expect(wrapper.find(".is-insertion-before, .is-insertion-after").exists()).toBe(true)
    window.dispatchEvent(pointer("pointerup", 3, 40, 20))
    await nextTick()
    expect(engine.getSnapshot().layout.root).toMatchObject({ type: "tabs", panelIds: ["b", "a"], activePanelId: "a" })
    if (original) Object.defineProperty(document, "elementFromPoint", { configurable: true, value: original }); else delete (document as Partial<Document>).elementFromPoint
    wrapper.unmount(); engine.dispose()
  })

  it("cancels pointer docking on Escape and pointer cancellation without mutation", async () => {
    const engine = createDockviewEngine({ panels: [{ id: "a" }, { id: "b" }], layout: { version: 1, root: { id: "root", type: "split", axis: "x", children: [{ id: "one", type: "tabs", panelIds: ["a"], activePanelId: "a" }, { id: "two", type: "tabs", panelIds: ["b"], activePanelId: "b" }], sizes: [{ mode: "flex", value: 1 }, { mode: "flex", value: 1 }] } } })
    const wrapper = mount(AffinoDockview, { props: { engine, panels: { a: defineComponent({ render: () => h("div", "A") }), b: defineComponent({ render: () => h("div", "B") }) } } })
    const zone = wrapper.get('[data-group-id="two"] [data-dock-position="center"]'), original = document.elementFromPoint
    Object.defineProperty(document, "elementFromPoint", { configurable: true, value: () => zone.element })
    wrapper.get('[data-dock-tab="a"]').element.dispatchEvent(pointer("pointerdown", 4, 20, 20))
    window.dispatchEvent(pointer("pointermove", 4, 80, 20))
    await nextTick()
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }))
    await nextTick()
    expect(engine.getPanelLocation("a")).toBe("one")
    expect(wrapper.find(".affino-dock-preview").exists()).toBe(false)
    wrapper.get('[data-dock-tab="a"]').element.dispatchEvent(pointer("pointerdown", 5, 20, 20))
    window.dispatchEvent(pointer("pointermove", 5, 80, 20))
    window.dispatchEvent(pointer("pointercancel", 5, 80, 20))
    expect(engine.getPanelLocation("a")).toBe("one")
    expect(document.body.style.userSelect).not.toBe("none")
    if (original) Object.defineProperty(document, "elementFromPoint", { configurable: true, value: original }); else delete (document as Partial<Document>).elementFromPoint
    wrapper.unmount(); engine.dispose()
  })
})

function pointer(type: string, pointerId: number, clientX: number, clientY: number): Event {
  const event = new Event(type, { bubbles: true, cancelable: true })
  Object.defineProperties(event, { pointerId: { value: pointerId }, clientX: { value: clientX }, clientY: { value: clientY }, button: { value: 0 } })
  return event
}
