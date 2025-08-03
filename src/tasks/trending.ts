import { DynamoDBClient, DeleteItemCommand } from "@aws-sdk/client-dynamodb";
import { PutCommand, BatchWriteCommand } from "@aws-sdk/lib-dynamodb";
import { getAllItems, batchWriteItems } from "../utils/dynamoDB";
import { MusicProject, Rating } from "../types";
import dotenv from "dotenv";

dotenv.config();

const client = new DynamoDBClient({ region: process.env.AWS_REGION_CODE });

const PROJECTS_TABLE = "Projects";
const REVIEWS_TABLE = "Reviews";
const RATINGS_TABLE = "Ratings";
const TRENDING_TABLE = "TrendingProjects";

const log10 = (x: number) => Math.log(x) / Math.LN10;

export const updateTrendingProjects = async () => {
  try {
    const [projects, reviews, ratings] = await Promise.all([
      getAllItems(client, PROJECTS_TABLE),
      getAllItems(client, REVIEWS_TABLE),
      getAllItems(client, RATINGS_TABLE),
    ]);

    const reviewCountMap: Record<string, number> = {};
    const ratingMap: Record<string, { total: number; count: number }> = {};

    reviews.forEach((r) => {
      reviewCountMap[r.project_id] = (reviewCountMap[r.project_id] || 0) + 1;
    });

    ratings.forEach((r: Rating) => {
      const id = r.project_id;
      if (!ratingMap[id]) ratingMap[id] = { total: 0, count: 0 };
      ratingMap[id].total += r.rating;
      ratingMap[id].count += 1;
    });

    const enriched = projects.map((project: MusicProject) => {
      const reviewCount = reviewCountMap[project.project_id] || 0;
      const ratingStats = ratingMap[project.project_id] || {
        total: 0,
        count: 0,
      };
      const ratingCount = ratingStats.count;
      const avgRating = ratingCount > 0 ? ratingStats.total / ratingCount : 0;

      const daysSinceRelease = Math.floor(
        (Date.now() - new Date(project.release_date).getTime()) /
          (1000 * 3600 * 24)
      );
      const freshnessBoost =
        daysSinceRelease <= 30 ? 5 : daysSinceRelease <= 60 ? 2 : 0;

      const trendingScore =
        log10(reviewCount + 1) * 3 +
        log10(ratingCount + 1) * 2 +
        avgRating * 1.5 +
        freshnessBoost;

      return {
        ...project,
        trendingScore,
        reviewCount,
        avgRating,
      };
    });

    const sorted = enriched
      .filter((p) => p.reviewCount > 0 || p.avgRating > 0)
      .sort((a, b) => b.trendingScore - a.trendingScore)
      .slice(0, 100); // Top 100 trending projects

    const now = new Date().toISOString();

    // Clear old trending data (optional if you overwrite)
    const trendingItems = sorted.map((project, index) => ({
      project_id: project.project_id,
      trending_score: project.trendingScore,
      rank: index + 1,
      last_computed: now,
    }));

    await batchWriteItems(client, trendingItems, TRENDING_TABLE, "project_id");

    console.log(
      `[TrendingTask] ✅ Updated ${trendingItems.length} trending projects`
    );
  } catch (err) {
    console.error("[TrendingTask] ❌ Error computing trending projects:", err);
  }
};

// If run directly (e.g., via `ts-node`)
if (require.main === module) {
  updateTrendingProjects();
}
