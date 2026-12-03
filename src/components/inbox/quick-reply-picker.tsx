"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import { ImagePlus, Loader2, MessageSquare, Pencil, Plus, Trash2, X, Zap } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  InteractiveBuilder,
  blankButtonsPayload,
} from "@/components/interactive/interactive-builder";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { QuickReply } from "@/types";
import { uploadAccountMedia, deleteAccountMedia, MEDIA_MAX_BYTES_BY_KIND } from "@/lib/storage/upload-media";

const CHAT_MEDIA_BUCKET = "chat-media";
import {
  interactivePayloadPreviewText,
  type InteractiveMessagePayload,
} from "@/lib/whatsapp/interactive";

interface QuickReplyPickerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onPick: (qr: QuickReply) => void;
}

interface QuickReplyDraft {
  id?: string;
  title: string;
  kind: "text" | "interactive";
  content_text: string;
  interactive_payload: InteractiveMessagePayload;
  image_url: string | null;
  image_path: string | null;
  image_name: string | null;
}

/**
 * Lists the account's saved quick replies for insertion into the
 * composer. Text snippets fill the textarea; interactive snippets open
 * the builder pre-filled (handled by the caller's `onPick`).
 */
export function QuickReplyPicker({
  open,
  onOpenChange,
  onPick,
}: QuickReplyPickerProps) {
  const t = useTranslations("Inbox.composer");
  const [items, setItems] = useState<QuickReply[]>([]);
  const [loading, setLoading] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<QuickReplyDraft | null>(null);
  const [saving, setSaving] = useState(false);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [newImagePath, setNewImagePath] = useState<string | null>(null);

  async function reloadItems() {
    const res = await fetch("/api/quick-replies", { cache: "no-store" });
    const data = await res.json().catch(() => ({}));
    if (res.ok) setItems((data.quick_replies as QuickReply[]) ?? []);
    else throw new Error("load_failed");
  }

  function addQuickReply() {
    setDraft({
      title: "",
      kind: "text",
      content_text: "",
      interactive_payload: blankButtonsPayload(),
      image_url: null,
      image_path: null,
      image_name: null,
    });
  }

  function editQuickReply(qr: QuickReply) {
    setDraft({
      id: qr.id,
      title: qr.title,
      kind: qr.kind,
      content_text: qr.content_text ?? "",
      interactive_payload: qr.interactive_payload ?? blankButtonsPayload(),
      image_url: qr.image_url ?? null,
      image_path: qr.image_path ?? null,
      image_name: qr.image_name ?? null,
    });
    setNewImagePath(null);
  }

  async function uploadImage(file?: File) {
    if (!file || !draft) return;
    if (!file.type.startsWith("image/") || !["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      toast.error(t("quickReplyImageInvalid"));
      return;
    }
    if (file.size > MEDIA_MAX_BYTES_BY_KIND.image) {
      toast.error(t("quickReplyImageTooLarge"));
      return;
    }
    setUploadingImage(true);
    try {
      const uploaded = await uploadAccountMedia(CHAT_MEDIA_BUCKET, file, "quick-replies");
      if (newImagePath) void deleteAccountMedia(CHAT_MEDIA_BUCKET, newImagePath).catch(() => {});
      setNewImagePath(uploaded.path);
      setDraft((current) => current ? { ...current, image_url: uploaded.publicUrl, image_path: uploaded.path, image_name: file.name } : current);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("quickReplySaveFailed"));
    } finally {
      setUploadingImage(false);
    }
  }

  function closeEditor(saved = false) {
    if (!saved && newImagePath) void deleteAccountMedia(CHAT_MEDIA_BUCKET, newImagePath).catch(() => {});
    setNewImagePath(null);
    setDraft(null);
  }

  async function saveQuickReply() {
    if (!draft) return;
    if (!draft.title.trim()) {
      toast.error(t("quickReplyTitleRequired"));
      return;
    }
    if (draft.kind === "text" && !draft.content_text.trim() && !draft.image_path) {
      toast.error(t("quickReplyTextRequired"));
      return;
    }

    const payload = draft.kind === "text"
      ? { title: draft.title, kind: "text", content_text: draft.content_text, image_path: draft.image_path, image_name: draft.image_name }
      : {
          title: draft.title,
          kind: "interactive",
          interactive_payload: draft.interactive_payload,
        };

    setSaving(true);
    try {
      const res = await fetch(
        draft.id ? `/api/quick-replies/${encodeURIComponent(draft.id)}` : "/api/quick-replies",
        {
          method: draft.id ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "save_failed");

      toast.success(t(draft.id ? "quickReplyUpdated" : "quickReplyCreated"));
      closeEditor(true);
      await reloadItems();
    } catch (error) {
      toast.error(
        error instanceof Error && error.message !== "save_failed"
          ? error.message
          : t("quickReplySaveFailed"),
      );
    } finally {
      setSaving(false);
    }
  }

  async function deleteQuickReply(qr: QuickReply) {
    if (!window.confirm(t("deleteQuickReplyConfirm", { title: qr.title }))) return;

    setDeletingId(qr.id);
    try {
      const res = await fetch(`/api/quick-replies/${encodeURIComponent(qr.id)}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error("delete_failed");
      setItems((current) => current.filter((item) => item.id !== qr.id));
      toast.success(t("quickReplyDeleted"));
    } catch {
      toast.error(t("quickReplyDeleteFailed"));
    } finally {
      setDeletingId(null);
    }
  }

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    void (async () => {
      try {
        const res = await fetch("/api/quick-replies", { cache: "no-store" });
        const data = await res.json().catch(() => ({}));
        if (!cancelled && res.ok) {
          setItems((data.quick_replies as QuickReply[]) ?? []);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open]);

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-md">
        <DialogHeader className="pr-10">
          <DialogTitle>{t("quickReplies")}</DialogTitle>
        </DialogHeader>
        <div className="flex justify-end">
          <Button type="button" size="sm" onClick={addQuickReply} className="shrink-0">
            <Plus className="size-4" />
            {t("newQuickReply")}
          </Button>
        </div>
        <div className="max-h-[60vh] overflow-y-auto">
          {loading ? (
            <div className="flex justify-center py-8">
              <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
            </div>
          ) : items.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">
              {t("quickRepliesEmpty")}
            </p>
          ) : (
            <ul className="flex flex-col gap-1">
              {items.map((qr) => (
                <li key={qr.id} className="flex items-stretch gap-1">
                  <button
                    type="button"
                    onClick={() => onPick(qr)}
                    className="flex min-w-0 flex-1 items-start gap-2 rounded-md border border-border bg-muted/40 p-2.5 text-left hover:border-primary/50 hover:bg-muted"
                  >
                    {qr.kind === "interactive" ? (
                      <Zap className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                    ) : (
                      <MessageSquare className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                    )}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-foreground">
                        {qr.title}
                      </span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {qr.kind === "interactive" && qr.interactive_payload
                          ? interactivePayloadPreviewText(qr.interactive_payload)
                          : qr.content_text || (qr.image_url ? t("quickReplyImageAlt") : "")}
                      </span>
                    </span>
                  </button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t("editQuickReply", { title: qr.title })}
                    title={t("editQuickReply", { title: qr.title })}
                    onClick={() => editQuickReply(qr)}
                    className="self-center text-muted-foreground hover:text-foreground"
                  >
                    <Pencil className="size-4" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    disabled={deletingId === qr.id}
                    aria-label={t("deleteQuickReply", { title: qr.title })}
                    title={t("deleteQuickReply", { title: qr.title })}
                    onClick={() => void deleteQuickReply(qr)}
                    className="self-center text-red-400 hover:bg-red-500/10 hover:text-red-300"
                  >
                    {deletingId === qr.id ? (
                      <Loader2 className="size-4 animate-spin" />
                    ) : (
                      <Trash2 className="size-4" />
                    )}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
        </DialogContent>
      </Dialog>

    <Dialog open={!!draft} onOpenChange={(isOpen) => !isOpen && !saving && closeEditor()}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>
              {draft?.id ? t("editQuickReplyTitle") : t("newQuickReplyTitle")}
            </DialogTitle>
            <DialogDescription>{t("quickReplyEditorDescription")}</DialogDescription>
          </DialogHeader>
          {draft && (
            <div className="max-h-[65vh] space-y-3 overflow-y-auto">
              <div>
                <label className="mb-1 block text-xs text-muted-foreground">
                  {t("quickReplyNameLabel")}
                </label>
                <Input
                  value={draft.title}
                  onChange={(event) => setDraft({ ...draft, title: event.target.value })}
                  placeholder={t("quickReplyNamePlaceholder")}
                  className="bg-muted text-foreground"
                />
              </div>
              <div className="flex gap-2">
                <Button
                  type="button"
                  variant={draft.kind === "text" ? "default" : "outline"}
                  onClick={() => setDraft({ ...draft, kind: "text" })}
                >
                  {t("quickReplyTextKind")}
                </Button>
                <Button
                  type="button"
                  variant={draft.kind === "interactive" ? "default" : "outline"}
                  onClick={() => {
                    if (newImagePath) void deleteAccountMedia(CHAT_MEDIA_BUCKET, newImagePath).catch(() => {});
                    setNewImagePath(null);
                    setDraft({ ...draft, kind: "interactive", image_url: null, image_path: null, image_name: null });
                  }}
                >
                  {t("quickReplyInteractiveKind")}
                </Button>
              </div>
              {draft.kind === "text" ? (
                <>
                  <Textarea
                    value={draft.content_text}
                    onChange={(event) => setDraft({ ...draft, content_text: event.target.value })}
                    placeholder={t("quickReplyMessagePlaceholder")}
                    className="min-h-28 bg-muted text-foreground"
                  />
                  {draft.image_url && (
                    <div className="relative mt-2 w-fit">
                      <Image src={draft.image_url} alt={draft.image_name ?? t("quickReplyImageAlt")} width={400} height={300} unoptimized className="max-h-36 max-w-full rounded-md border border-border object-contain" />
                      <Button type="button" variant="destructive" size="icon-sm" className="absolute -right-2 -top-2" aria-label={t("quickReplyRemoveImage")} onClick={() => {
                        if (newImagePath) void deleteAccountMedia(CHAT_MEDIA_BUCKET, newImagePath).catch(() => {});
                        setNewImagePath(null);
                        setDraft({ ...draft, image_url: null, image_path: null, image_name: null });
                      }}><X className="size-3" /></Button>
                    </div>
                  )}
                  <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-border px-3 py-2 text-sm hover:bg-muted">
                    {uploadingImage ? <Loader2 className="size-4 animate-spin" /> : <ImagePlus className="size-4" />}
                    {t("quickReplyAddImage")}
                    <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" disabled={uploadingImage} onChange={(event) => { void uploadImage(event.target.files?.[0]); event.currentTarget.value = ""; }} />
                  </label>
                </>
              ) : (
                <InteractiveBuilder
                  value={draft.interactive_payload}
                  onChange={(interactive_payload) =>
                    setDraft({ ...draft, interactive_payload })
                  }
                />
              )}
            </div>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => closeEditor()} disabled={saving || uploadingImage}>
              {t("cancel")}
            </Button>
            <Button type="button" onClick={() => void saveQuickReply()} disabled={saving || uploadingImage}>
              {saving && <Loader2 className="size-4 animate-spin" />}
              {t("saveQuickReply")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
