import { useEffect, useState } from "react";
import { Button, Field, Input, Text, makeStyles, tokens } from "@fluentui/react-components";
import { EditorContent, useEditor } from "@tiptap/react";
import type { JSONContent } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import Highlight from "@tiptap/extension-highlight";

const useStyles = makeStyles({
  section: { display: "flex", flexDirection: "column", gap: tokens.spacingVerticalS, minWidth: 0 },
  toolbar: { display: "flex", flexWrap: "wrap", alignItems: "end", gap: tokens.spacingHorizontalS },
  editor: {
    backgroundColor: tokens.colorNeutralBackground1, border: `1px solid ${tokens.colorNeutralStroke1}`,
    borderRadius: tokens.borderRadiusMedium,
    "& .tiptap": {
      padding: tokens.spacingHorizontalL, minHeight: "180px", maxHeight: "420px",
      overflowY: "auto", overflowWrap: "anywhere", lineHeight: tokens.lineHeightBase400,
      "&:focus-visible": { outline: `2px solid ${tokens.colorStrokeFocus2}`, outlineOffset: "2px" },
      "& p": { marginTop: tokens.spacingVerticalS, marginBottom: tokens.spacingVerticalS },
    },
  },
});

export function OutreachEditor({ value, disabled, onChange }: {
  value: JSONContent; disabled: boolean; onChange: (value: JSONContent) => void;
}) {
  const styles = useStyles();
  const [href, setHref] = useState(""), [linkError, setLinkError] = useState("");
  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        blockquote: false, code: false, codeBlock: false, heading: false,
        horizontalRule: false, strike: false, trailingNode: false,
        link: { openOnClick: false, autolink: false, linkOnPaste: false, protocols: ["https"] },
      }),
      Highlight.configure({ multicolor: false }),
    ],
    content: value, editable: !disabled, immediatelyRender: false, shouldRerenderOnTransaction: true,
    editorProps: { attributes: { role: "textbox", "aria-label": "Email message", "aria-multiline": "true" } },
    onUpdate: ({ editor: current }) => {
      if (!current.state.doc.eq(current.schema.nodeFromJSON(value))) onChange(current.getJSON());
    },
  });
  useEffect(() => { editor?.setEditable(!disabled); }, [editor, disabled]);
  useEffect(() => {
    if (editor && !editor.state.doc.eq(editor.schema.nodeFromJSON(value))) {
      editor.commands.setContent(value, { emitUpdate: false });
    }
  }, [editor, value]);

  function applyLink() {
    setLinkError("");
    try {
      const url = new URL(href);
      if (url.protocol !== "https:" || url.username || url.password) throw new Error("Use an HTTPS link without credentials.");
      editor?.chain().focus().extendMarkRange("link").setLink({ href: url.href }).run();
    } catch (error) {
      setLinkError(error instanceof Error ? error.message : "Enter a valid HTTPS link.");
    }
  }
  const unavailable = disabled || !editor;
  return <section className={styles.section} aria-label="Message formatting">
    <div className={styles.toolbar} role="toolbar" aria-label="Email formatting">
      <Button disabled={unavailable} aria-pressed={editor?.isActive("bold") ?? false}
        onClick={() => editor?.chain().focus().toggleBold().run()}>Bold</Button>
      <Button disabled={unavailable} aria-pressed={editor?.isActive("italic") ?? false}
        onClick={() => editor?.chain().focus().toggleItalic().run()}>Italic</Button>
      <Button disabled={unavailable} aria-pressed={editor?.isActive("underline") ?? false}
        onClick={() => editor?.chain().focus().toggleUnderline().run()}>Underline</Button>
      <Button disabled={unavailable} aria-pressed={editor?.isActive("highlight") ?? false}
        onClick={() => editor?.chain().focus().toggleHighlight().run()}>Highlight</Button>
      <Button disabled={unavailable} aria-pressed={editor?.isActive("bulletList") ?? false}
        onClick={() => editor?.chain().focus().toggleBulletList().run()}>Bullet list</Button>
      <Button disabled={unavailable} aria-pressed={editor?.isActive("orderedList") ?? false}
        onClick={() => editor?.chain().focus().toggleOrderedList().run()}>Numbered list</Button>
      <Button disabled={unavailable} onClick={() => editor?.chain().focus().unsetAllMarks().clearNodes().run()}>Clear formatting</Button>
      <Button disabled={unavailable || !editor.can().undo()} onClick={() => editor?.chain().focus().undo().run()}>Undo</Button>
      <Button disabled={unavailable || !editor.can().redo()} onClick={() => editor?.chain().focus().redo().run()}>Redo</Button>
    </div>
    <div className={styles.editor}><EditorContent editor={editor} /></div>
    <div className={styles.toolbar}>
      <Field label="HTTPS link" validationMessage={linkError} validationState={linkError ? "error" : "none"}>
        <Input disabled={unavailable} value={href} onChange={(_, data) => setHref(data.value)} placeholder="https://example.invalid" />
      </Field>
      <Button disabled={unavailable || !href.trim()} onClick={applyLink}>Apply link to selection</Button>
      <Button disabled={unavailable} onClick={() => editor?.chain().focus().unsetLink().run()}>Remove link</Button>
    </div>
    <Text size={200}>Edit the shared message only. Resource lists and the review link are generated separately. Images and raw HTML are not supported.</Text>
  </section>;
}
