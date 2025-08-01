import { Request, Response } from "express";
import { v4 as uuidv4 } from "uuid";
import { DynamoDBClient, DeleteItemCommand } from "@aws-sdk/client-dynamodb";
import { GetCommand, PutCommand } from "@aws-sdk/lib-dynamodb";
import { asyncHandler } from "../middleware/asyncHandler";
import { updateItem, itemsByFilter, getAllItems } from "../utils/dynamoDB";
import { getSignedImage } from "../utils/s3";
import { S3Client } from "@aws-sdk/client-s3";
import { DiaryEntry } from "../types";
import jwt from "jsonwebtoken"

const client = new DynamoDBClient({ region: process.env.AWS_REGION_CODE });
const s3Client = new S3Client({ region: process.env.AWS_REGION_CODE });
const DIARY_TABLE = "DiaryEntries";
const FOLLOW_TBALE = "Follows";
const USERS_TABLE = "Users";
const PROJECTS_TABLE = "Projects";

export const getFriendsDiaryEntries = asyncHandler(
  async (req: Request, res: Response) => {
    try {
      const {
        project_id,
        year,
        month,
        limit = 20,
        offset = 0,
      } = req.query;

      // Get user ID from token
      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith("Bearer ")) {
        return res.status(401).json({
          message: "Authorization header missing or malformed",
        });
      }

      const token = authHeader.split(" ")[1];
      const decoded = jwt.decode(token) as { sub?: string } | null;

      if (!decoded?.sub) {
        return res.status(401).json({
          message: "Invalid token payload",
        });
      }

      const userId = decoded.sub;

      const followingIds = await itemsByFilter(
        client,
        { follower_id: userId },
        FOLLOW_TBALE,
        "equals"
      );

      let entries = (
        await Promise.all(
          followingIds.map((user_id: string) =>
            itemsByFilter(client, { user_id }, DIARY_TABLE, "equals")
          )
        )
      ).flat();

      // Apply filters
      if (project_id) {
        entries = entries.filter(
          (entry: DiaryEntry) => entry.project_id === project_id
        );
      }
      if (year) {
        entries = entries.filter(
          (entry: DiaryEntry) =>
            new Date(entry.entry_date).getFullYear() ===
            parseInt(year as string)
        );
      }
      if (month) {
        entries = entries.filter(
          (entry: DiaryEntry) =>
            new Date(entry.entry_date).getMonth() + 1 ===
            parseInt(month as string)
        );
      }

      // Sort by entry date (newest first)
      entries.sort(
        (a: DiaryEntry, b: DiaryEntry) =>
          new Date(b.entry_date).getTime() - new Date(a.entry_date).getTime()
      );

      // Apply pagination
      const startIndex = parseInt(offset as string);
      const endIndex = startIndex + parseInt(limit as string);
      const paginatedEntries = entries.slice(startIndex, endIndex);

      // Enhance entries with user and project details
      const enhancedEntries = await Promise.all(
        paginatedEntries.map(async (entry: DiaryEntry) => {
          const enhancedEntry = { ...entry };
          let project, user;
          // Get user details
          try {
            const userResult = await client.send(
              new GetCommand({
                TableName: USERS_TABLE,
                Key: { user_id: entry.user_id },
              })
            );
            if (userResult.Item) {
              let user = userResult.Item;
              if (user.avatar_url) {
                user.avatar_url = await getSignedImage(
                  s3Client,
                  user.avatar_url.key
                );
              }
              // Remove sensitive information
              delete user.email;
            }
          } catch (error) {
            console.error("Error fetching user for diary entry:", error);
          }

          // Get project details
          try {
            const projectResult = await client.send(
              new GetCommand({
                TableName: PROJECTS_TABLE,
                Key: { project_id: entry.project_id },
              })
            );
            if (projectResult.Item) {
              project = projectResult.Item;
              if (project.cover_image) {
                project.cover_image = await getSignedImage(
                  s3Client,
                  project.cover_image.key
                );
              }
            }
          } catch (error) {
            console.error("Error fetching project for diary entry:", error);
          }

          return { ...enhancedEntry, project, user };
        })
      );

      res.json({
        entries: enhancedEntries,
        total: entries.length,
        has_more: endIndex < entries.length,
      });
    } catch (error: any) {
      console.error("Get diary entries error:", error);
      res.status(500).json({ error: "Internal server error" });
    }
  }
);
