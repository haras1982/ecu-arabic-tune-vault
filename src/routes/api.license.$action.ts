import { createFileRoute } from "@tanstack/react-router";
import { proxyLicense } from "@/lib/license/proxy";

export const Route = createFileRoute("/api/license/$action")({
  server: {
    handlers: {
      POST: ({ request, params }) => proxyLicense(params.action, request),
    },
  },
});
