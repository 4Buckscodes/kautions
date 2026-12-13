import { handleApiRequest } from "@/core/http/router";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = (req: Request) => handleApiRequest(req);
export const POST = (req: Request) => handleApiRequest(req);
