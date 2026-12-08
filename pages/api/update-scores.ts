import { createHash, timingSafeEqual } from "crypto";
import type { NextApiRequest, NextApiResponse } from "next";

import { prisma } from "@/lib/prisma";

// No UI, cron, or script calls this route. The User model has no admin role,
// so a session check would either lock the endpoint out or let any signed-in
// user recompute every score. Callers must send
// `Authorization: Bearer <UPDATE_SCORES_SECRET>`.
const SECRET_ENV = "UPDATE_SCORES_SECRET";

const hashesMatch = (provided: string, secret: string): boolean => {
  const providedHash = createHash("sha256").update(provided).digest();
  const secretHash = createHash("sha256").update(secret).digest();
  return timingSafeEqual(providedHash, secretHash);
};

const isAuthorized = (req: NextApiRequest): boolean => {
  const secret = process.env[SECRET_ENV];
  if (!secret) {
    console.error(`${SECRET_ENV} is not set; refusing to update scores.`);
    return false;
  }

  const header = req.headers.authorization;
  if (typeof header !== "string" || !header.startsWith("Bearer ")) {
    return false;
  }

  const provided = header.slice("Bearer ".length).trim();
  if (!provided) {
    return false;
  }

  return hashesMatch(provided, secret);
};

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  if (!isAuthorized(req)) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  try {
    // ✅ Get all fights where results are set
    const completedFights = await prisma.fight.findMany({
      where: { winner: { not: null }, method: { not: null } },
    });

    if (!completedFights.length) {
      return res.status(400).json({ error: "No completed fights found." });
    }

    for (const fight of completedFights) {
      // ✅ Find all user picks for this fight
      const picks = await prisma.pick.findMany({
        where: { fightId: fight.id },
      });

      for (const pick of picks) {
        let score = 0;

        // ✅ Award 1 point if they guessed the winner correctly
        if (pick.chosenFighter === fight.winner) {
          score += 1;
          // ✅ Award bonus 2 points if they guessed the method correctly
          if (pick.predictMethod === fight.method) {
            score += 2;
          }
        }

        // ✅ Update the pick's score
        await prisma.pick.update({
          where: { id: pick.id },
          data: { score },
        });
      }
    }

    return res.status(200).json({ message: "Scores updated successfully!" });
  } catch (error) {
    console.error("❌ Error updating scores:", error);
    return res.status(500).json({ error: "Failed to update scores" });
  }
}
