import cors from "cors";
import express, {
  type NextFunction,
  type Request,
  type Response,
} from "express";
import helmet from "helmet";
import { Scalar } from "@scalar/express-api-reference";
import { getEnv } from "./config/env.js";
import { buildOpenApiSpec } from "./lib/openapi.js";
import { errorHandler } from "./middleware/error-handler.js";
import { renderWelcomePage } from "./views/welcome-page.js";

import authRouter from "./routes/auth.route.js";
import userRouter from "./routes/user.route.js";
import branchRouter from "./routes/branch.route.js";
import tenantRouter from "./routes/tenant.route.js";
import catalogueRouter from "./routes/catalogue.route.js";
import inventoryRouter from "./routes/inventory.route.js";
import customerRouter from "./routes/customer.route.js";
import ussdRouter from "./routes/ussd.route.js";
import paymentRouter from "./routes/payment.route.js";
import saleRouter from "./routes/sale.route.js";
import publicRouter from "./routes/public.route.js";

export const app = express();

app.disable("x-powered-by");
app.use(
  helmet({
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false,
  }),
);

app.use(cors({ origin: getEnv().CORS_ORIGINS }));
app.use(express.json({ limit: "1mb" }));

app.use("/api/auth", authRouter);
app.use("/api/users", userRouter);
app.use("/api/branches", branchRouter);
app.use("/api/tenant", tenantRouter);
app.use("/api/catalogue", catalogueRouter);
app.use("/api/inventory", inventoryRouter);
app.use("/api/customers", customerRouter);
app.use("/api/ussd-channels", ussdRouter);
app.use("/api/payments", paymentRouter);
app.use("/api/sales", saleRouter);
app.use("/api/public", publicRouter);

app.get("/", (_req, res) => {
  res.status(200).type("html").send(renderWelcomePage());
});

app.get("/openapi.json", (_req, res) => {
  res.json(buildOpenApiSpec());
});

// Use app.get("/docs", ...) so Scalar serves the HTML reference page directly
app.get(
  "/docs",
  Scalar({
    content: () => buildOpenApiSpec(),
  }),
);

app.use((_req, res) => {
  res.status(404).json({ error: "Not found" });
});

app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
  if (err instanceof SyntaxError && "body" in err) {
    res.status(400).json({ error: "Malformed JSON body" });
    return;
  }
  errorHandler(err, req, res, next);
});
