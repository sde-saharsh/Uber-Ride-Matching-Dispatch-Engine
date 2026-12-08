import Redis from "ioredis";

const redis = new Redis({
    host: process.env.REDIS_HOST,
    port: process.env.REDIS_PORT,

    maxRetriesPerRequest: 3
});

redis.on("connect",()=>{
    console.log("Redis connected Successfully");
});

redis.on("error",(error)=>{
    console.error("Redis connection error:", error.message);
});

export default redis;