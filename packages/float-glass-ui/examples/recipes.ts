import type { Demo } from "./catalog";

// Each recipe is checked against the packed declarations, without a repo alias.
const save = '() => UI.toast("已保存")';
const pin =
	'<UI.IconButton label="置顶" icon="pin" onClick={() => UI.toast("已置顶")} />';
const groups = '[[{ label: "保存照片", icon: "image", run: ' + save + " }]]";
const row =
	'<UI.ListRow label="布莱埃斯湖" description="南蒂罗尔" icon="image" />';
const search = `<UI.SearchField label="搜索相册" clearLabel="清空" name="q"
      placeholder="搜索相册" value={query} onChange={setQuery} />`;
function overlay(label: string, node: string, modal = false) {
	return `  const { show } = UI.useOverlays();
  return (
    <UI.Button onClick={${node.includes("event.") ? "event" : "()"} => show(
      ${node}${modal ? ", { modal: true }" : ""}
    )}>
      ${label}
    </UI.Button>
  );`;
}

const recipes: Record<Demo, string> = {
	TabBar: `  const [album, setAlbum] = useState<"lake" | "night">("lake");
  return (
    <UI.TabBar label="相册" value={album} onChange={setAlbum}
      items={[
        { value: "lake", label: "湖泊", icon: "image" },
        { value: "night", label: "星空", icon: "focus" }
      ]} />
  );`,
	ToastHost: `  // GlassProvider 已包含 ToastHost，全局只挂载一次。
  const [removed, setRemoved] = useState(false);
  return (
    <UI.Button disabled={removed} onClick={() => {
      setRemoved(true);
      UI.toast("已移至最近删除", {
        label: "撤销", run: () => setRemoved(false)
      });
    }}>
      {removed ? "已删除" : "删除照片"}
    </UI.Button>
  );`,
	Segments: `  const [ratio, setRatio] = useState("full");
  return (
    <UI.Segments label="显示比例" name="ratio"
      options={[["full", "铺满"], ["square", "方形"]]}
      value={ratio} onChange={setRatio} />
  );`,
	Toolbar: `  return (
    <UI.Toolbar label="照片工具">
      <UI.ToolbarGroup label="文件">
        ${pin}
        <UI.TextButton label="保存" onClick={${save}} />
      </UI.ToolbarGroup>
    </UI.Toolbar>
  );`,
	ToolbarGroup: `  return (
    <UI.ToolbarGroup label="照片操作">
      ${pin}
      <UI.TextButton label="保存" onClick={${save}} />
    </UI.ToolbarGroup>
  );`,
	Islands: `  return (
    <UI.Islands onBack={() => history.back()}>
      ${pin}
    </UI.Islands>
  );`,
	BottomBar: `  const [query, setQuery] = useState("");
  return (
    <UI.BottomBar>
      ${search}
    </UI.BottomBar>
  );`,
	Screen: `  return (
    <div style={{ height: "100dvh" }}>
      <UI.Screen title="我的相册" note="按地点整理">
        <UI.ListGroup label="最近浏览">
          ${row}
        </UI.ListGroup>
      </UI.Screen>
    </div>
  );`,
	MenuButton: `  return (
    <UI.ToolbarGroup>
      <UI.MenuButton label="更多" icon="more"
        groups={${groups}} />
    </UI.ToolbarGroup>
  );`,
	Menu: overlay(
		"照片操作",
		`<UI.Menu label="照片操作" anchor={UI.from(event.currentTarget)}
        groups={${groups}} />`,
	),
	SettingsMenu: overlay(
		"设置",
		`<UI.SettingsMenu label="设置" backLabel="返回"
        anchor={UI.from(event.currentTarget)}
        items={[{
          id: "size", label: "字号",
          children: [16, 20, 24].map(n => ({
            id: String(n), label: n + " px",
            onSelect: () => UI.toast("已选择 " + n + " px")
          }))
        }]} />`,
	),
	Popover: overlay(
		"照片信息",
		`<UI.Popover label="照片信息" anchor={UI.from(event.currentTarget)}>
        <div style={{ padding: 18 }}>布莱埃斯湖 · 意大利</div>
      </UI.Popover>`,
	),
	ActionSheet: overlay(
		"照片操作",
		`<UI.ActionSheet title="照片操作" cancelLabel="取消"
        returnFocusTo={event.currentTarget}
        actions={[{ id: "save", label: "保存", onSelect: ${save} }]} />`,
		true,
	),
	Confirm: overlay(
		"删除",
		`<UI.Confirm title="删除照片？" text="删除后无法恢复。"
        action="删除" onAction={() => UI.toast("已删除")} />`,
		true,
	),
	Sheet: overlay(
		"查看详情",
		`<UI.Sheet title="照片信息">
        <p>布莱埃斯湖 · 南蒂罗尔</p>
      </UI.Sheet>`,
		true,
	),
	FormDialog: overlay(
		"重命名",
		`<UI.FormDialog title="重命名" returnFocusTo={event.currentTarget}
        cancelLabel="取消" submitLabel="保存" errorLabel="保存失败"
        onSubmit={data => {
          const title = String(data.get("title") ?? "").trim();
          if (!title) throw new Error("标题不能为空");
          UI.toast("已保存 " + title);
        }}>
        <UI.TextField name="title" label="照片标题" required />
        <UI.Checkbox name="pinned" label="置顶" />
      </UI.FormDialog>`,
		true,
	),
	TextField: `  const [title, setTitle] = useState("布莱埃斯湖");
  return (
    <UI.TextField name="title" label="照片标题" required maxLength={24}
      value={title} onChange={event => setTitle(event.currentTarget.value)}
      error={title.trim() ? undefined : "请填写照片标题"} />
  );`,
	TextArea: `  const [note, setNote] = useState("");
  return (
    <UI.TextArea name="note" label="旅行笔记" rows={3} maxLength={120}
      hint={note.length + " / 120"} placeholder="记录此刻"
      value={note} onChange={event => setNote(event.currentTarget.value)} />
  );`,
	Select: `  return (
    <UI.Select label="相册" name="album" defaultValue="lake">
      <option value="lake">湖泊</option>
      <option value="night">星空</option>
    </UI.Select>
  );`,
	Checkbox: `  return (
    <UI.Checkbox label="显示拍摄地点" name="place" defaultChecked />
  );`,
	SearchField: `  const [query, setQuery] = useState("");
  return (
    ${search}
  );`,
	FilterChips: `  const [tags, setTags] = useState<string[]>([]);
  return (
    <UI.FilterChips label="筛选" name="tags"
      options={[{ value: "lake", label: "湖泊" }, { value: "night", label: "星空" }]}
      value={tags} onChange={setTags} />
  );`,
	Switch: `  const [visible, setVisible] = useState(true);
  return (
    <UI.Switch label="显示地点" name="place"
      checked={visible} onChange={setVisible} />
  );`,
	Slider: `  const [value, setValue] = useState(100);
  return (
    <UI.Slider label="照片亮度" name="brightness" min={35} max={120}
      value={value} onChange={setValue} formatValue={n => n + "%"} />
  );`,
	Stepper: `  const [size, setSize] = useState(24);
  return (
    <UI.Stepper label="字号" name="size" min={16} max={44} step={2}
      decreaseLabel="缩小" increaseLabel="放大"
      value={size} onChange={setSize} formatValue={n => n + " px"} />
  );`,
	ListGroup: `  return (
    <UI.ListGroup label="我的相册">
      ${row}
    </UI.ListGroup>
  );`,
	ListRow: `  return (
    <UI.ListRow label="布莱埃斯湖" description="南蒂罗尔"
      onClick={() => UI.toast("已打开")}
      trailing={${pin}} />
  );`,
	SwipeRow: `  return (
    <UI.SwipeRow label="照片操作" onClick={() => UI.toast("已打开")}
      actions={[{ label: "删除", short: "删除", icon: "trash",
        danger: true, run: () => UI.toast("已删除") }]}>
      <span className="ui-row-label">布莱埃斯湖</span>
    </UI.SwipeRow>
  );`,
	EmptyState: `  return (
    <UI.EmptyState title="相册还是空的" icon="image"
      description="添加第一张照片，开始记录旅程。" />
  );`,
	Button: `  const [busy, setBusy] = useState(false);
  return (
    <UI.Button variant="primary" icon="check" loading={busy}
      loadingLabel="保存中" onClick={async () => {
        setBusy(true);
        try {
          await new Promise(resolve => setTimeout(resolve, 1000));
          UI.toast("已保存");
        } finally {
          setBusy(false);
        }
      }}>保存</UI.Button>
  );`,
	IconButton: `  return ${pin};`,
	TextButton: `  return <UI.TextButton label="保存" onClick={${save}} />;`,
	Icon: '  return <UI.Icon name="image" size={24} />;',
};

export function recipe(name: Demo) {
	const body = recipes[name];
	const state = body.includes("useState")
		? 'import { useState } from "react";\n'
		: "";
	return `"use client";

${state}import * as UI from "@yumg/float-glass-ui";
import "@yumg/float-glass-ui/style.css";

function Example() {
${body}
}

export default function App() {
  return (
    <UI.GlassProvider labels={{ back: "返回", cancel: "取消", close: "关闭" }}>
      <Example />
    </UI.GlassProvider>
  );
}
`;
}
