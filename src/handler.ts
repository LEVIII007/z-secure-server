import serverless from "serverless-http";
import express from "express";
import cors from "cors";
import "dotenv/config";
import "./config/redis";
import "./config/redis-store";
import { ProtectionHandler } from "./handlers/protection-handler";

const app = express();

// * Middleware
app.use(cors({ origin: "*" }));
app.use(express.json());
app.use(express.urlencoded({ extended: false }));

// * Routes
app.post("/protection", ProtectionHandler);

app.get("/", (req, res) => {
  res.status(200).json({ message: "Welcome to Z-secure service!" });
});

// * 404 Handler
app.use((req, res) => {
  res.status(404).json({ error: "Not Found" });
});

// * Export handler for serverless
export const handler = serverless(app);
