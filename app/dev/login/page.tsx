import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { mockActors } from "@/lib/mock-actors";
import { getSession, isDevLoginEnabled, requestHost } from "@/lib/session";

export const dynamic = "force-dynamic";

/**
 * /dev/login — หน้าเข้าระบบสำหรับนักพัฒนา (ไม่ต้องมีบัญชีจุฬา)
 * ใช้ได้เฉพาะเมื่อ DEV_LOGIN_ENABLED=true และไม่ใช่โดเมน production
 */
export default async function DevLoginPage() {
  const h = await headers();
  if (!isDevLoginEnabled(requestHost(h))) notFound();

  const session = await getSession();

  return (
    <main className="mx-auto max-w-lg px-6 py-16">
      <p className="mb-2 inline-block rounded bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">
        เฉพาะตอนพัฒนา
      </p>
      <h1 className="mb-2 text-2xl font-semibold text-slate-900">
        เข้าระบบแบบนักพัฒนา
      </h1>
      <p className="mb-6 text-sm text-slate-600">
        เลือก mock actor เพื่อเข้าระบบ หลังเข้าแล้วยังสลับบทบาทจาก dropdown
        ได้ทุกบทบาท ผู้ใช้จริงเข้าผ่านหน้ากลางของคณะเท่านั้น
      </p>

      {session && (
        <p className="mb-6 rounded border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700">
          ตอนนี้เข้าระบบเป็น <strong>{session.name}</strong>
          {session.dev ? " (dev)" : ""} ·{" "}
          <a href="/logout" className="text-indigo-600 underline">
            ออกจากระบบ
          </a>
        </p>
      )}

      <ul className="space-y-2">
        {mockActors.map((actor) => (
          <li key={actor.id}>
            <form action="/api/dev/login" method="post">
              <input type="hidden" name="actorId" value={actor.id} />
              <button
                type="submit"
                className="flex w-full items-center justify-between rounded border border-slate-200 bg-white px-4 py-3 text-left text-sm hover:border-indigo-300 hover:bg-indigo-50"
              >
                <span className="font-medium text-slate-900">{actor.name}</span>
                <span className="text-xs text-slate-500">{actor.role}</span>
              </button>
            </form>
          </li>
        ))}
      </ul>
    </main>
  );
}
