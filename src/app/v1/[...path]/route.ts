import { after } from "next/server";
import { handleApiRequest } from "@/core/http/router";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// `after` keeps the function alive for outbox delivery once the response has been sent (Vercel freezes it otherwise).
const handle = (req: Request) => handleApiRequest(req, { defer: (task) => after(task) });
export const GET = handle;
export const POST = handle;
export const PATCH = handle;
