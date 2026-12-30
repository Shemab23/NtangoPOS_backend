import type { Request, Response, NextFunction, RequestHandler } from "express";
import { ZodError, type ZodType, type z } from "zod";

export interface ValidationTargets<
  TBody extends ZodType = ZodType<unknown>,
  TQuery extends ZodType = ZodType<unknown>,
  TParams extends ZodType = ZodType<unknown>,
> {
  body?: TBody;
  query?: TQuery;
  params?: TParams;
}

export interface ValidatedData<
  TBody = unknown,
  TQuery = unknown,
  TParams = unknown,
> {
  body: TBody;
  query: TQuery;
  params: TParams;
}

declare global {
  namespace Express {
    interface Request {
      validated?: ValidatedData<any, any, any>;
    }
  }
}

export function validate<
  TBody extends ZodType = ZodType<unknown>,
  TQuery extends ZodType = ZodType<unknown>,
  TParams extends ZodType = ZodType<unknown>,
>(schemas: ValidationTargets<TBody, TQuery, TParams>): RequestHandler {
  return (req: Request, res: Response, next: NextFunction): void => {
    try {
      const parsedBody = schemas.body ? schemas.body.parse(req.body) : req.body;
      const parsedQuery = schemas.query
        ? schemas.query.parse(req.query)
        : req.query;
      const parsedParams = schemas.params
        ? schemas.params.parse(req.params)
        : req.params;

      if (schemas.body) {
        req.body = parsedBody;
      }

      req.validated = {
        body: parsedBody,
        query: parsedQuery,
        params: parsedParams,
      };

      next();
    } catch (err) {
      if (err instanceof ZodError) {
        res.status(400).json({
          error: "VALIDATION_ERROR",
          message: "Request validation failed",
          issues: err.issues.map((issue) => ({
            path: issue.path.join("."),
            code: issue.code,
            message: issue.message,
          })),
        });
        return;
      }

      next(err);
    }
  };
}

export type TypedRequest<
  TBody extends ZodType = ZodType<unknown>,
  TQuery extends ZodType = ZodType<unknown>,
  TParams extends ZodType = ZodType<unknown>,
> = Request & {
  validated?: ValidatedData<z.infer<TBody>, z.infer<TQuery>, z.infer<TParams>>;
};
