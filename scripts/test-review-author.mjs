import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const { default: ts } = await import("typescript");
const zod = await import("zod");

const files = new Map();
const start = (name) => readFileSync(new URL("../" + name, import.meta.url), "utf8");
function evaluate(name, dependencies) {
  if (files.has(name)) return files.get(name);
  const js = ts.transpileModule(start(name), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
  const module = { exports: {} };
  new Function("require", "module", "exports", js)((id) => {
    if (Object.hasOwn(dependencies, id)) return dependencies[id];
    throw new Error(`Unexpected import in ${name}: ${id}`);
  }, module, module.exports);
  files.set(name, module.exports);
  return module.exports;
}

class NextResponse extends Response {
  static json(body, init) { return new NextResponse(JSON.stringify(body), init); }
}
let creates = 0, edits = 0, reports = 0;
const table = { id: "id", slug: "slug", userId: "uid", placeId: "pid" };
const fakeDb = { select: () => ({ from: () => ({ innerJoin: () => ({ where: () => [{ slug: "mekan" }] }) }) }) };
const reviewMock = {
  DISCLOSURES: ["none", "invited", "gifted", "sponsored", "employee", "owner_related"],
  RETURN_INTENTS: ["evet", "hayır", "emin değil"],
  reviewsTag: (s) => s,
  createReview: async (_, __, ___, input) => { creates++; assert.equal(input.authorAcknowledgment, ack.REVIEW_AUTHOR_ACK_VERSION); return { ok: true, id: "one", status: "pending" }; },
  updateReview: async (_, __, ___, input) => { edits++; assert.equal(input.authorAcknowledgment, ack.REVIEW_AUTHOR_ACK_VERSION); return { ok: true, id: "one", status: "published" }; },
  reportReview: async (_, userId, id, reason) => { reports++; assert.equal(userId, "two"); assert.equal(id, reviewId); assert.equal(reason, "kisisel_veri: Yorumda özel bilgi var."); return { ok: true }; },
};
const ack = evaluate("lib/community/reviewAuthorAck.ts", {});
const api = evaluate("lib/community/reviewApi.ts", {
  "next/server": { NextResponse, after: () => {} }, "next/cache": { revalidateTag: () => {} }, zod,
  "@/lib/auth": { currentUser: async (headers) => headers.has("x-test-auth") ? { id: "two" } : null }, "@/lib/db/client": { getDb: () => fakeDb },
  "@/lib/ai/ratelimit": { rateStore: () => ({ incr: async () => 1 }) }, "./http": { sameOrigin: () => true },
  "./reviews": reviewMock, "drizzle-orm": { eq: () => true }, "@/lib/db/schema": { places: table },
  "@/lib/score/compute": { recomputePlace: () => null }, "@/lib/live": { scoreTags: () => [] }, "./reviewAuthorAck": ack,
});
const common = { "next/server": { NextResponse }, zod, "@/lib/community/reviews": reviewMock, "@/lib/community/reviewRules": { rulesFor: () => ({}) }, "@/lib/community/reviewApi": api };
const post = evaluate("app/api/reviews/route.ts", { ...common, "@/lib/signals": { countable: () => false }, "@/lib/kampanya": { isCode: () => false }, "@/lib/kampanya/server": {} });
const edit = evaluate("app/api/reviews/[id]/route.ts", { ...common, "next/cache": {}, "@/lib/media/storage": {}, "@/lib/media/photoArchive": {}, "@/lib/live": {}, "drizzle-orm": { and: () => true, eq: () => true }, "@/lib/db/schema": { places: table, reviews: table } });
const report = evaluate("app/api/reviews/[id]/report/route.ts", common);

const reviewId = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
const ctx = { params: Promise.resolve({ id: reviewId }) };
const content = { body: "Burada kendi ziyaretimden ayrıntılar veriyorum.", visitMonth: "2026-12", overall: 8, ratings: {}, returnIntent: "evet", disclosure: "none" };
const send = (value, method, signedIn = true) => new Request("https://www.gidenler.com/api/reviews/", {
  method, headers: { "content-type": "application/json", ...(signedIn ? { "x-test-auth": "yes" } : {}) }, body: JSON.stringify(value),
});
for (const item of [{}, { authorAcknowledgment: false }, { authorAcknowledgment: true }, { authorAcknowledgment: "eski-sürüm" }, { authorAcknowledgment: null }]) {
  const a = await post.POST(send({ ...content, ...item, slug: "mekan" }, "POST"));
  const b = await edit.PATCH(send({ ...content, ...item }, "PATCH"), ctx);
  for (const r of [a, b]) { assert.equal(r.status, 400); assert.equal((await r.json()).error, "author_acknowledgment_required"); }
}
assert.equal(creates + edits, 0);
assert.equal(ack.hasReviewAuthorAck(Object.create({ authorAcknowledgment: ack.REVIEW_AUTHOR_ACK_VERSION })), false);
const authorAcknowledgment = ack.REVIEW_AUTHOR_ACK_VERSION;
assert.equal((await post.POST(send({ ...content, slug: "mekan", authorAcknowledgment }, "POST", false))).status, 401);
assert.equal((await post.POST(send({ ...content, slug: "mekan", authorAcknowledgment }, "POST"))).status, 201);
assert.equal((await edit.PATCH(send({ ...content, authorAcknowledgment }, "PATCH"), ctx)).status, 200);
assert.deepEqual([creates, edits], [1, 1]);
assert.equal((await report.POST(send({ reason: "kisisel_veri", note: "Yorumda özel bilgi var." }, "POST", false), ctx)).status, 401);
assert.equal((await report.POST(send({ reason: "kisisel_veri", note: "Yorumda özel bilgi var." }, "POST"), ctx)).status, 200);
assert.equal(reports, 1);
assert.match(start("lib/community/reviews.ts"), /kind: "review_report", refTable: "reviews", refId: id/);

const form = start("app/yaz/[slug]/WriteForm.tsx");
assert.match(form, /\[authorAcknowledged, setAuthorAcknowledged\] = useState\(false\)/);
assert.match(form, /type="checkbox" checked=\{authorAcknowledged\}/);
assert.match(form, /disabled=\{!canSend \|\| !authorAcknowledged\} onClick=\{publish\}/);
for (const line of form.split("\n").filter((x) => /saveDraft\(entitySlug|encodeHandoff\(\{ b:/.test(x))) assert.doesNotMatch(line, /authorAck/);
assert.match(form, /disabled=\{!canSend\} onClick=\{async \(\) =>/); // sign-in plus kept draft don't depend on the acknowledgement.
assert.match(form, /href="\/kurallar\//);
assert.match(form, /href="\/kullanim-kosullari\//);
assert.match(form, /href="\/gizlilik\//);
const terms = start("app/kullanim-kosullari/page.tsx"), privacy = start("app/gizlilik/page.tsx"), intake = start("app/hukuki-basvuru/page.tsx");
assert.match(terms, /benimsendiği veya içindeki iddiaların doğrulandığı anlamına gelmez/);
assert.match(terms, /mevzuattan doğan yükümlülüklerini sınırlamaz/);
assert.match(privacy, /kişisel veri işleme için açık rıza değildir/);
assert.match(privacy, /araç başvuruyu iletmez/);
assert.match(intake, /Bu sayfadaki araç, başvurunu göndermez/);
assert.doesNotMatch(start("app/hukuki-basvuru/LegalRequestForm.tsx"), /\bfetch\(/);
const Button = Symbol("Button"), Link = Symbol("Link");
const jsx = (type, props) => ({ type, props });
const runtime = { jsx, jsxs: jsx, Fragment: Symbol("Fragment") };
let hook = 0, account = "in", acknowledgedOverride;
const component = evaluate("app/yaz/[slug]/WriteForm.tsx", {
  "react/jsx-runtime": runtime, "next/link": { __esModule: true, default: Link },
  react: { useEffect: () => {}, useState: (value) => {
    const i = hook++;
    const preset = { 0: content.body, 1: content.visitMonth, 3: "evet", 5: 8 };
    return [i === 12 ? (acknowledgedOverride ?? value) : (preset[i] ?? value), (next) => { if (i === 12) acknowledgedOverride = next; }];
  } },
  "@/components/write/PhotoPicker": { usePhotoPicks: () => ({ picks: [], enabled: false, rights: false }) },
  "@/lib/store": { useUserData: () => ({ reactions: [] }) }, "@/lib/community/accountState": { useAccountStatus: () => account },
  "@/lib/community/signin": {}, "@/lib/community/authErrors": {}, "@/lib/drafts": {},
  "@/lib/community/reviewAuthorAck": ack, "@/lib/kampanya/client": {}, "@/lib/inapp": { HANDOFF_MAX: 5000 },
  "@/components/deneyim/InAppNotice": { useInApp: () => null }, "@/lib/oneri/key": {}, "@/components/ui/Button": { Button },
});
const render = () => { hook = 0; return component.WriteForm({ entityName: "Bir mekân", entitySlug: "mekan", categoryLabel: "Restoran", returnQuestion: "Yeniden gider misin?", dimensions: [], regulated: false, isReal: true }); };
function walk(n) { if (Array.isArray(n)) return n.flatMap(walk); if (!n || typeof n !== "object") return []; return [n, ...walk(n.props?.children)]; }
let elements = walk(render());
const input = elements.find((n) => n.props?.["data-review-author-ack"] === true);
assert.equal(input.props.checked, false);
assert.equal(elements.find((n) => n.type === Button && n.props.children === "Deneyimi yayınla").props.disabled, true);
input.props.onChange({ target: { checked: true } });
elements = walk(render());
assert.equal(elements.find((n) => n.props?.["data-review-author-ack"] === true).props.checked, true);
assert.equal(elements.find((n) => n.type === Button && n.props.children === "Deneyimi yayınla").props.disabled, false);
for (const href of ["/kurallar/", "/kullanim-kosullari/", "/gizlilik/"]) assert.ok(elements.some((n) => n.type === Link && n.props.href === href));
account = "anon";
elements = walk(render());
assert.equal(elements.some((n) => n.props?.["data-review-author-ack"] === true), false);
assert.equal(elements.find((n) => n.type === Button && n.props.children === "Google ile giriş yap ve yayınla").props.disabled, false);
console.log("Review author acknowledgement: API, draft safety, reporting and policy contracts OK");
