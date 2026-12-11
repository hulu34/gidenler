import { NextResponse } from "next/server";
import { z } from "zod";
import { createReview } from "@/lib/community/reviews";
import { rulesFor } from "@/lib/community/reviewRules";
import { H, ReviewPublicationBody, fail, guard, lockOnce, refresh, reviewAuthorAckError } from "@/lib/community/reviewApi";
import { countable, recordSignal } from "@/lib/signals";
import { isCode } from "@/lib/kampanya";
import { recordCampaign } from "@/lib/kampanya/server";

/* POST /api/reviews — deneyim yayınla. Giriş zorunlu; kullanıcı başına saatte 5, aynı mekân ve aynı ziyaret ayı için tek etkin deneyim; aynı gönderimin tekrarı tek kayıt. */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/* kaynak: "en son nerede yemek yedin?" akışının kampanya kodu (isteğe bağlı) — yalnız toplu sayaç; deneyime ve puana yazılmaz */
const Body = ReviewPublicationBody.extend({ slug: z.string().min(1).max(120).regex(/^[a-z0-9-]+$/), kaynak: z.string().max(24).optional() }).strict();

export async function POST(req: Request) {
  const g = await guard(req, { write: true, limit: { key: "rvc", max: 5, windowSec: 3600 } });
  if (g instanceof NextResponse) return g;
  let raw: unknown;
  try { raw = await req.json(); } catch { return NextResponse.json({ error: "invalid_json" }, { status: 400, headers: H }); }
  const acknowledgmentError = reviewAuthorAckError(raw);
  if (acknowledgmentError) return acknowledgmentError;
  const p = Body.safeParse(raw);
  if (!p.success) return NextResponse.json({ error: "invalid_body", message: "Form eksik ya da hatalı." }, { status: 400, headers: H });
  const { slug, kaynak, ...input } = p.data;
  const rules = rulesFor(slug);
  if (!rules) return fail("unknown_place", 404);
  if (!(await lockOnce(`${g.user.id}:${slug}`))) return NextResponse.json({ error: "busy", message: "Deneyimin zaten gönderiliyor." }, { status: 409, headers: H });
  const r = await createReview(g.db, g.user, slug, input, rules);
  if (!r.ok) return r.error === "exists" ? NextResponse.json({ error: "exists", id: r.id, message: "Bu ay için bu mekâna zaten bir deneyimin var; onu düzenleyebilirsin. Başka bir ziyaret için farklı ayı seç." }, { status: 409, headers: H }) : fail(r.error, r.error === "unknown_place" ? 404 : 400);
  /* aynı gönderimin tekrarı: yeni kayıt yok, puan yeniden hesaplanmaz */
  if (r.replay) return NextResponse.json(r, { status: 200, headers: H });
  refresh(slug);
  /* dönüşüm: yalnız sunucuda gerçekten oluşan yeni kayıt sayılır (tekrar gönderim değil); üretimde test/işletme hesabı sayılmaz */
  const kind = (g.user as { kind?: string | null }).kind;
  if (kaynak && isCode(kaynak) && (process.env.VERCEL_ENV !== "production" || (kind !== "test" && kind !== "business")))
    await recordCampaign(g.db, kaynak, "tamam", req.headers).catch(() => false);
  /* keşif sinyali: yalnız yayımlanan deneyim, gerçek kullanıcı (test/işletme hesabı değil), test isteği değil */
  if (r.status === "published" && (g.user as { kind?: string | null }).kind !== "test" && (g.user as { kind?: string | null }).kind !== "business" && countable(req.headers))
    await recordSignal(g.db, { slug, kind: "review", who: [`kullanici:${g.user.id}`] }).catch(() => {});
  return NextResponse.json(r, { status: 201, headers: H });
}
