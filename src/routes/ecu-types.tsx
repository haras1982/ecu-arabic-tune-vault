import { createFileRoute } from "@tanstack/react-router";
import { Cpu, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { useEcu } from "@/lib/ecu/store";
import { Btn, Card, Modal, Mono, PageHeader } from "@/components/ecu/ui";
import { ConfirmModal, EcuForm, SoftwareForm } from "@/components/ecu/forms";
import { formatSize } from "@/services/ecuProcessingEngine";
import type { EcuType } from "@/services/ecuTypes";

export const Route = createFileRoute("/ecu-types")({
  validateSearch: (s: Record<string, unknown>): { open?: string | undefined } => ({
    open: typeof s["open"] === "string" ? (s["open"] as string) : undefined,
  }),
  head: () => ({
    meta: [
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { title: "إدارة أنواع ECU — ECU Master Lab" },
      { name: "description", content: "إضافة وتعديل أنواع وحدات التحكم ECU ومواصفاتها." },
      { property: "og:title", content: "إدارة أنواع ECU — ECU Master Lab" },
      {
        property: "og:description",
        content: "أنواع وحدات التحكم والمعالجات وأحجام الملفات القياسية.",
      },
    ],
  }),
  component: EcuTypesPage,
});

function EcuTypesPage() {
  const { ecuTypes, software, profiles, deleteEcu } = useEcu();
  const { open } = Route.useSearch();
  const navigate = Route.useNavigate();
  const [form, setForm] = useState<{ ecu?: EcuType } | null>(null);
  const [del, setDel] = useState<EcuType | null>(null);
  const [addSw, setAddSw] = useState<string | null>(null);
  const drawer = ecuTypes.find((e) => e.id === open);
  const linked = drawer ? software.filter((s) => s.ecuTypeId === drawer.id) : [];
  return (
    <>
      <PageHeader
        title="إدارة أنواع الكنترول ECU"
        sub="اضغط على أي نوع لعرض أرقام Software المرتبطة به"
        actions={
          <Btn onClick={() => setForm({})}>
            <Plus className="h-4 w-4" />
            إضافة نوع ECU
          </Btn>
        }
      />
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {ecuTypes.map((e) => {
          const n = software.filter((s) => s.ecuTypeId === e.id).length;
          return (
            <Card key={e.id} className="cursor-pointer p-5 transition hover:border-primary">
              <div onClick={() => navigate({ search: { open: e.id } })}>
                <div className="flex items-start justify-between">
                  <div className="flex items-center gap-3">
                    <div className="grid h-10 w-10 place-items-center rounded-lg bg-navy text-primary">
                      <Cpu className="h-5 w-5" />
                    </div>
                    <div>
                      <Mono className="text-lg font-bold">{e.code}</Mono>
                      <div className="text-xs text-muted-foreground" dir="ltr">
                        {e.manufacturer}
                      </div>
                    </div>
                  </div>
                  <span className="rounded-full bg-accent px-2.5 py-0.5 text-xs font-semibold text-accent-foreground">
                    <Mono>{n}</Mono> سوفت وير
                  </span>
                </div>
                <dl className="mt-4 grid grid-cols-2 gap-2 text-xs">
                  <div>
                    <dt className="text-muted-foreground">MCU</dt>
                    <dd>
                      <Mono>{e.mcu || "—"}</Mono>
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">الحجم القياسي</dt>
                    <dd>
                      <Mono>{formatSize(e.expectedSizeBytes)}</Mono>
                    </dd>
                  </div>
                </dl>
                {e.notes && (
                  <p className="mt-3 line-clamp-2 text-xs text-muted-foreground">{e.notes}</p>
                )}
              </div>
              <div className="mt-4 flex gap-2 border-t border-border pt-3">
                <Btn
                  variant="ghost"
                  className="px-2 py-1 text-xs"
                  onClick={() => setForm({ ecu: e })}
                >
                  <Pencil className="h-3.5 w-3.5" />
                  تعديل
                </Btn>
                <Btn
                  variant="ghost"
                  className="px-2 py-1 text-xs text-destructive"
                  onClick={() =>
                    n
                      ? toast.error("لا يمكن حذف نوع مرتبط بسجلات Software")
                      : profiles.some((p) => p.ecuTypeId === e.id)
                        ? toast.error("لا يمكن حذف نوع مرتبط بقواعد معالجة")
                        : setDel(e)
                  }
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  حذف
                </Btn>
              </div>
            </Card>
          );
        })}
      </div>
      <Modal
        side
        open={!!drawer}
        onClose={() => navigate({ search: {} })}
        title={drawer ? `أرقام Software — ${drawer.code}` : ""}
      >
        {drawer && (
          <>
            <Btn className="mb-4" onClick={() => setAddSw(drawer.id)}>
              <Plus className="h-4 w-4" />
              إضافة Software تحت هذا النوع
            </Btn>
            {linked.length === 0 ? (
              <p className="text-sm text-muted-foreground">لا توجد أرقام Software مسجلة.</p>
            ) : (
              <div className="space-y-2">
                {linked.map((s) => (
                  <div key={s.id} className="rounded-lg border border-border p-3">
                    <div className="flex justify-between">
                      <Mono className="font-bold">{s.softwareNumber}</Mono>
                      {s.modified ? (
                        <span className="rounded-full bg-success/12 px-2 text-xs font-semibold text-success">
                          {s.modified.tag}
                        </span>
                      ) : (
                        <span className="text-xs text-muted-foreground">بدون ملف معدّل</span>
                      )}
                    </div>
                    {s.original && (
                      <div className="mt-1 text-xs text-muted-foreground">
                        <Mono>
                          {s.original.fileName} · {formatSize(s.original.sizeBytes)}
                        </Mono>
                      </div>
                    )}
                    {s.notes && <p className="mt-1 text-xs">{s.notes}</p>}
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </Modal>
      {form && <EcuForm open ecu={form.ecu} onClose={() => setForm(null)} />}
      {addSw && (
        <SoftwareForm open defaults={{ ecuTypeId: addSw }} onClose={() => setAddSw(null)} />
      )}
      <ConfirmModal
        open={!!del}
        onClose={() => setDel(null)}
        onConfirm={() => del && deleteEcu(del.id)}
        text={`حذف نوع ECU ${del?.code ?? ""}؟`}
      />
    </>
  );
}
