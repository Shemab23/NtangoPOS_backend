import request from "supertest";
import { describe, expect, it } from "vitest";
import { app } from "../app";
import { welcome } from "../lib/welcome";

describe("GET /", () => {
  it("serves the centered welcome page as HTML", async () => {
    const response = await request(app).get("/");

    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toContain("text/html");
    expect(response.text).toContain("<!doctype html>");
    expect(response.text).toContain(welcome.title);
    expect(response.text).toContain(welcome.message);
    expect(response.text).toContain("display: grid");
    expect(response.text).toContain("place-items: center");
    expect(response.text).toContain("text-align: center");
  });
});

describe("unknown routes", () => {
  it("returns a JSON 404 so only / is served", async () => {
    const response = await request(app).get("/not-a-route");

    expect(response.status).toBe(404);
    expect(response.headers["content-type"]).toContain("application/json");
    expect(response.body).toEqual({ error: "Not found" });
  });
});
