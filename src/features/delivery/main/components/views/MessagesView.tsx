'use client';

import React, { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Bell,
  Bike,
  ClipboardList,
  Copy,
  HelpCircle,
  MapPin,
  Pencil,
  Plus,
  Rocket,
  Trash2,
  X,
} from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import type { MessageTemplate } from '@/features/delivery/main/types';
import { resolveTemplateText } from '@/features/delivery/main/lib/message-templates';

const ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  Bell,
  HelpCircle,
  Rocket,
  ClipboardList,
  MapPin,
  Bike,
};

export interface MessageTemplateDraft {
  title: string;
  template: string;
  category: MessageTemplate['category'];
}

export interface MessagesViewProps {
  templates: MessageTemplate[];
  orderNumber: string;
  onOrderNumberChange: (value: string) => void;
  onCreateTemplate: (draft: MessageTemplateDraft) => void;
  onUpdateTemplate: (id: string, draft: MessageTemplateDraft) => void;
  onDeleteTemplate: (id: string) => void;
  /** 選填：把範本整組換回新版六則建議（自訂會被覆蓋，呼叫端負責寫回資料）。 */
  onResetTemplates?: () => void;
}

const previewOf = (text: string, limit = 46) => {
  const firstLine = text.split('\n').find((line) => line.trim().length > 0) ?? '';
  const flat = firstLine.trim();
  return flat.length > limit ? `${flat.slice(0, limit)}…` : flat;
};

/**
 * 訊息頁（舊版 D1 復原）。
 *
 * 版面照舊：上方「訂單編號（選填）」＋「新增範本」，下方分「客戶訊息」「平台訊息」；
 * 卡片本身可點（複製完整訊息），右側編輯／刪除各有自己的按鈕。
 * 單號只影響「貼出去的文字」，不會改寫範本原文。
 */
export const MessagesView = ({
  templates,
  orderNumber,
  onOrderNumberChange,
  onCreateTemplate,
  onUpdateTemplate,
  onDeleteTemplate,
  onResetTemplates,
}: MessagesViewProps) => {
  const { toast } = useToast();
  const [editing, setEditing] = useState<{ mode: 'new' | 'edit'; id?: string } | null>(null);
  const [draft, setDraft] = useState<MessageTemplateDraft>({ title: '', template: '', category: 'customer' });
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);

  const customerTemplates = useMemo(() => templates.filter((item) => item.category === 'customer'), [templates]);
  const platformTemplates = useMemo(() => templates.filter((item) => item.category === 'platform'), [templates]);

  const openNew = () => {
    setDraft({ title: '新範本', template: '', category: 'customer' });
    setEditing({ mode: 'new' });
  };

  const openEdit = (item: MessageTemplate) => {
    setDraft({ title: item.title, template: item.template, category: item.category });
    setEditing({ mode: 'edit', id: item.id });
  };

  const save = () => {
    const title = draft.title.trim() || '未命名範本';
    if (!draft.template.trim()) {
      toast({ variant: 'destructive', title: '內文不能空白', description: '請先輸入要貼出去的訊息內容。' });
      return;
    }
    if (editing?.mode === 'edit' && editing.id) {
      onUpdateTemplate(editing.id, { ...draft, title });
      toast({ title: '已儲存範本', description: `「${title}」已更新。` });
    } else {
      onCreateTemplate({ ...draft, title });
      toast({ title: '已新增範本', description: `「${title}」已加入清單。` });
    }
    setEditing(null);
  };

  const copy = async (item: MessageTemplate) => {
    const text = resolveTemplateText(item.template, orderNumber);
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const area = document.createElement('textarea');
        area.value = text;
        area.style.position = 'fixed';
        area.style.opacity = '0';
        document.body.appendChild(area);
        area.select();
        const ok = document.execCommand('copy');
        document.body.removeChild(area);
        if (!ok) throw new Error('execCommand copy failed');
      }
      toast({ title: '已複製訊息', description: `「${item.title}」已複製到剪貼簿。` });
    } catch (error) {
      console.error('Copy failed:', error);
      toast({
        variant: 'destructive',
        title: '複製失敗',
        description: '系統未授權剪貼簿權限，請長按訊息內容自行複製。',
      });
    }
  };

  const deleteTemplate = (item: MessageTemplate) => {
    if (confirmDeleteId !== item.id) {
      setConfirmDeleteId(item.id);
      window.setTimeout(() => setConfirmDeleteId((current) => (current === item.id ? null : current)), 4000);
      return;
    }
    setConfirmDeleteId(null);
    onDeleteTemplate(item.id);
    toast({ title: '已刪除範本', description: `「${item.title}」已移除。` });
  };

  const renderSection = (label: string, items: MessageTemplate[]) => (
    <div className="space-y-2">
      <p className="px-1 text-xs font-semibold text-muted-foreground">
        {label}（{items.length}）
      </p>
      {items.length === 0 ? (
        <Card>
          <CardContent className="p-3 text-center text-sm text-muted-foreground">尚無範本</CardContent>
        </Card>
      ) : (
        items.map((item) => {
          const Icon = ICONS[item.icon] ?? HelpCircle;
          const rendered = resolveTemplateText(item.template, orderNumber);
          const confirming = confirmDeleteId === item.id;
          return (
            <Card key={item.id} className="overflow-hidden border-primary/20 bg-[linear-gradient(100deg,hsl(var(--background)),hsl(var(--muted)/0.45))]">
              <div className="flex items-center gap-3 p-3">
                <button
                  type="button"
                  onClick={() => void copy(item)}
                  className="flex flex-1 items-center gap-3 text-left"
                  aria-label={`複製 ${item.title}`}
                >
                  <div className="rounded-lg border border-border/70 bg-accent/80 p-2.5">
                    <Icon className="h-4 w-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold">{item.title}</p>
                    <p className="truncate text-[11px] text-muted-foreground">
                      {item.category === 'platform' ? '平台' : '客戶'} · {previewOf(rendered)}
                    </p>
                  </div>
                </button>
                <div className="flex shrink-0 items-center gap-1">
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8"
                    aria-label={`編輯 ${item.title}`}
                    onClick={() => openEdit(item)}
                  >
                    <Pencil className="h-4 w-4 text-muted-foreground" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className={`h-8 w-8 ${confirming ? 'text-destructive' : 'text-destructive/80'}`}
                    aria-label={`刪除 ${item.title}`}
                    onClick={() => deleteTemplate(item)}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              </div>
              {confirming && (
                <p className="border-t border-destructive/30 bg-destructive/10 px-3 py-1 text-[11px] font-semibold text-destructive">
                  再按一次垃圾桶就刪除「{item.title}」
                </p>
              )}
            </Card>
          );
        })
      )}
    </div>
  );

  return (
    <div className="page-content pb-24">
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-sm">訂單編號（選填）</CardTitle>
          <CardDescription className="text-xs">
            輸入後會自動代入訊息範本中；留白就不顯示單號那一行。
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 pt-0">
          <Input
            type="text"
            inputMode="text"
            autoCapitalize="none"
            autoCorrect="off"
            className="h-10 text-sm font-medium"
            placeholder="在此輸入訂單編號（例：00123）"
            value={orderNumber}
            onChange={(event) => onOrderNumberChange(event.target.value)}
          />
          <Button className="h-10 w-full text-sm font-bold" onClick={openNew}>
            <Plus className="mr-1 h-4 w-4" />
            新增範本
          </Button>
          {onResetTemplates && (
            <Button
              variant={confirmReset ? 'destructive' : 'outline'}
              className="h-10 w-full text-xs font-semibold"
              onClick={() => {
                if (!confirmReset) {
                  setConfirmReset(true);
                  window.setTimeout(() => setConfirmReset(false), 4000);
                  return;
                }
                setConfirmReset(false);
                onResetTemplates();
                toast({ title: '已套用新版建議範本', description: '六則範本已換成新版文字。' });
              }}
            >
              {confirmReset ? '再按一次：覆蓋成新版六則（自訂會消失）' : '套用新版建議範本'}
            </Button>
          )}
        </CardContent>
      </Card>

      {renderSection('客戶訊息', customerTemplates)}
      {renderSection('平台訊息', platformTemplates)}

      <p className="px-1 text-[11px] leading-snug text-muted-foreground">
        點範本卡片就複製完整訊息（只寫剪貼簿，貼到外送平台即可）。單號不會改寫範本原文。
      </p>

      {editing && (
        <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/60 p-3" onClick={() => setEditing(null)}>
          <Card className="w-full max-w-md border-border/70 bg-card" onClick={(event) => event.stopPropagation()}>
            <CardContent className="space-y-3 p-4">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-black">{editing.mode === 'new' ? '新增範本' : '編輯範本'}</h2>
                <Button variant="ghost" size="icon" className="h-8 w-8 rounded-lg" onClick={() => setEditing(null)}>
                  <X className="h-4 w-4" />
                </Button>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-semibold" htmlFor="template-title">標題</Label>
                <Input
                  id="template-title"
                  className="h-9"
                  value={draft.title}
                  onChange={(event) => setDraft((prev) => ({ ...prev, title: event.target.value }))}
                  placeholder="例：詢問是否上樓"
                />
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-semibold" htmlFor="template-body">內文</Label>
                <textarea
                  id="template-body"
                  className="h-32 w-full rounded-xl border border-input bg-background px-3 py-2 text-sm leading-relaxed outline-none focus-visible:ring-1 focus-visible:ring-ring"
                  value={draft.template}
                  onChange={(event) => setDraft((prev) => ({ ...prev, template: event.target.value }))}
                  placeholder={'要貼出去的內容；單號用 單號#... 當占位符'}
                />
                <p className="text-[11px] text-muted-foreground">
                  占位符 <code className="rounded bg-muted px-1">單號#...</code> 會在複製時換成上方輸入的單號；留白則整段移除。
                </p>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">分類</Label>
                <div className="grid grid-cols-2 gap-2">
                  {([
                    ['customer', '客戶訊息'],
                    ['platform', '平台訊息'],
                  ] as const).map(([value, label]) => (
                    <Button
                      key={value}
                      type="button"
                      variant={draft.category === value ? 'default' : 'outline'}
                      className="h-9 rounded-xl text-xs font-bold"
                      onClick={() => setDraft((prev) => ({ ...prev, category: value }))}
                    >
                      {label}
                    </Button>
                  ))}
                </div>
              </div>

              <div className="flex gap-2 pt-1">
                <Button variant="outline" className="h-10 flex-1 rounded-xl text-sm font-semibold" onClick={() => setEditing(null)}>
                  取消
                </Button>
                <Button className="h-10 flex-1 rounded-xl text-sm font-black" onClick={save}>
                  儲存
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
};
