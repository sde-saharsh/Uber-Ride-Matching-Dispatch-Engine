import express from "express";
import dotenv from "dotenv";
import { connectDB } from "./config/database.js";
import redis from "./config/redis.js";

dotenv.config();

const app = express();

app.use(express.json());

app.get("/health", (req, res) => {
    res.status(200).json({
        success: true,
        message: "Uber Ride Dispatch Engine is running"
    });
});

const PORT = process.env.PORT || 5000;

const startServer = async () => {
    try {
        await connectDB();

        const response = await redis.ping();

        if(response != "PONG"){
            throw new Error("Redis health check failed");
        }

        console.log("Redis health check successful");

        app.listen(PORT, () => {
            console.log(`Server running on port ${PORT}`);
        });

    } catch (error) {
        console.error("Server startup failed:", error.message);
        process.exit(1);
    }
};

startServer();