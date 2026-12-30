export interface OpenApiRouteDoc {
  method: "get" | "post" | "patch" | "delete";
  path: string;
  tag: string;
  summary: string;
  description?: string;
  requiresAuth?: boolean;
  requestBodySchema?: Record<string, unknown>;
  queryParams?: Array<{
    name: string;
    required?: boolean;
    description?: string;
  }>;
  pathParams?: Array<{ name: string; description?: string }>;
  responses: Record<string, { description: string }>;
}

const registeredRoutes: OpenApiRouteDoc[] = [];

export function registerRoute(doc: OpenApiRouteDoc) {
  registeredRoutes.push(doc);
}

export function buildOpenApiSpec() {
  const paths: Record<string, Record<string, unknown>> = {};

  for (const r of registeredRoutes) {
    const pathItem = (paths[r.path] ??= {});
    const parameters: Array<Record<string, unknown>> = [];

    for (const p of r.pathParams ?? []) {
      parameters.push({
        name: p.name,
        in: "path",
        required: true,
        schema: { type: "string", format: "uuid" },
        description: p.description ?? "",
      });
    }

    for (const q of r.queryParams ?? []) {
      parameters.push({
        name: q.name,
        in: "query",
        required: q.required ?? false,
        schema: { type: "string" },
        description: q.description ?? "",
      });
    }

    pathItem[r.method] = {
      tags: [r.tag],
      summary: r.summary,
      description: r.description ?? "",
      ...(r.requiresAuth !== false ? { security: [{ bearerAuth: [] }] } : {}),
      ...(parameters.length > 0 ? { parameters } : {}),
      ...(r.requestBodySchema
        ? {
            requestBody: {
              required: true,
              content: {
                "application/json": {
                  schema: r.requestBodySchema,
                },
              },
            },
          }
        : {}),
      responses: Object.fromEntries(
        Object.entries(r.responses).map(([code, val]) => [
          code,
          { description: val.description },
        ]),
      ),
    };
  }

  return {
    openapi: "3.1.0",
    info: {
      title: "NtangoPOS V1 API",
      version: "1.0.0",
      description:
        "Multi-tenant offline-first POS API. Money is integer RWF. No EBM/EIS fiscal claims.",
    },
    components: {
      securitySchemes: {
        bearerAuth: {
          type: "http",
          scheme: "bearer",
          bearerFormat: "JWT",
        },
      },
    },
    paths,
  };
}
