import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import pg from "pg";

const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) {
  throw new Error("Missing DATABASE_URL in environment variables.");
}

// 1. Create a native PostgreSQL connection pool using the runtime env string
const pool = new pg.Pool({ connectionString: databaseUrl });

// 2. Bind it into Prisma 7 Driver Adapter
const adapter = new PrismaPg(pool);

// 3. Inject the adapter safely into the client constructor
export const prisma = new PrismaClient({ adapter });

export const disconnectDatabase = async (): Promise<void> => {
  await prisma.$disconnect();
  await pool.end();
};
