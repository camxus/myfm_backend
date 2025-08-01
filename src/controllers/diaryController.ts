import { Request, Response } from "express";
import { v4 as uuidv4 } from "uuid";
import { DynamoDBClient, DeleteItemCommand } from "@aws-sdk/client-dynamodb";
import { GetCommand, PutCommand } from "@aws-sdk/lib-dynamodb";
import { marshall } from "@aws-sdk/util-dynamodb";
import { AuthRequest } from "../middleware/auth";
import { asyncHandler } from "../middleware/asyncHandler";
import { validationErrorHandler } from "../middleware/errorMiddleware";
import {
  createDiaryEntrySchema,
  updateDiaryEntrySchema,
} from "../utils/validation/diaryValidation";
import { updateItem, itemsByFilter, getAllItems } from "../utils/dynamoDB";
import { getSignedImage } from "../utils/s3";
import { S3Client } from "@aws-sdk/client-s3";
import { DiaryEntry } from "../types";

const client = new DynamoDBClient({ region: process.env.AWS_REGION_CODE });
const s3Client = new S3Client({ region: process.env.AWS_REGION_CODE });
const DIARY_TABLE = "DiaryEntries";
const FOLLOW_TBALE = "Follows";
const USERS_TABLE = "Users";
const PROJECTS_TABLE = "Projects";

export const getDiaryEntries = asyncHandler(
  async (req: Request, res: Response) => {
    try {
      const {
        user_id,
        project_id,
        year,
        month,
        limit = 20,
        offset = 0,
      } = req.query;

      let entries = await itemsByFilter(
        client,
        { user_id: user_id },
        DIARY_TABLE,
        "equals"
      );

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
                project.cover_image = await getSignedImage(s3Client, project.cover_image.key);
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

export const getDiaryEntry = asyncHandler(
  async (req: Request, res: Response) => {
    try {
      const { entryId } = req.params;

      const result = await client.send(
        new GetCommand({
          TableName: DIARY_TABLE,
          Key: { enry_id: entryId },
        })
      );

      if (!result.Item) {
        return res.status(404).json({ error: "Diary entry not found" });
      }

      let enhancedEntry = { ...result.Item };

      // Get user details
      try {
        const userResult = await client.send(
          new GetCommand({
            TableName: USERS_TABLE,
            Key: { user_id: result.Item.user_id },
          })
        );
        if (userResult.Item) {
          let user = userResult.Item;
          if (user.avatar_url) {
            user.avatar_url = await getSignedImage(s3Client, user.avatar_url.key);
          }
          // Remove sensitive information
          delete user.email;
          enhancedEntry.user = user;
        }
      } catch (error) {
        console.error("Error fetching user for diary entry:", error);
      }

      // Get project details
      try {
        const projectResult = await client.send(
          new GetCommand({
            TableName: PROJECTS_TABLE,
            Key: { project_id: result.Item.project_id },
          })
        );
        if (projectResult.Item) {
          let project = projectResult.Item;
          if (project.cover_image) {
            project.cover_image = await getSignedImage(s3Client, project.cover_image.key);
          }
          enhancedEntry.project = project;
        }
      } catch (error) {
        console.error("Error fetching project for diary entry:", error);
      }

      res.json(enhancedEntry);
    } catch (error: any) {
      console.error("Get diary entry error:", error);
      res.status(500).json({ error: "Internal server error" });
    }
  }
);

export const createDiaryEntry = asyncHandler(
  async (req: AuthRequest, res: Response) => {
    try {
      const { error, value } = createDiaryEntrySchema.validate(req.body);
      if (error) throw validationErrorHandler(error);

      const { project_id, entry_date, rating, notes, is_rewatch } = value;

      // Check if user already has an entry for this project on this date
      const existingEntries = await itemsByFilter(
        client,
        { user_id: req.user!.sub, project_id, entry_date },
        DIARY_TABLE,
        "equals"
      );

      if (existingEntries && existingEntries.length > 0) {
        return res.status(400).json({
          error: "You already have a diary entry for this project on this date",
        });
      }

      const diaryEntry: DiaryEntry = {
        entry_id: uuidv4(),
        user_id: req.user!.sub,
        project_id,
        entry_date,
        rating,
        notes,
        is_rewatch: is_rewatch || false,
        created_at: new Date().toISOString(),
      };

      await client.send(
        new PutCommand({
          TableName: DIARY_TABLE,
          Item: diaryEntry,
        })
      );

      res.status(201).json(diaryEntry);
    } catch (error: any) {
      console.error("Create diary entry error:", error);
      if (error.status) {
        res.status(error.status).json({ error: error.message });
      } else {
        res.status(500).json({ error: "Internal server error" });
      }
    }
  }
);

export const updateDiaryEntry = asyncHandler(
  async (req: AuthRequest, res: Response) => {
    try {
      const { entryId } = req.params;
      const { error, value } = updateDiaryEntrySchema.validate(req.body);
      if (error) throw validationErrorHandler(error);

      // Check if diary entry exists and user owns it
      const existingEntry = await client.send(
        new GetCommand({
          TableName: DIARY_TABLE,
          Key: { entry_id: entryId },
        })
      );

      if (!existingEntry.Item) {
        return res.status(404).json({ error: "Diary entry not found" });
      }

      if (existingEntry.Item.user_id !== req.user!.sub) {
        return res
          .status(403)
          .json({ error: "Not authorized to update this diary entry" });
      }

      const updatedEntry = await updateItem(
        client,
        {
          ...value,
          entry_id: entryId,
          updated_at: new Date().toISOString(),
        },
        DIARY_TABLE,
        "entry_id"
      );

      res.json(updatedEntry);
    } catch (error: any) {
      console.error("Update diary entry error:", error);
      if (error.status) {
        res.status(error.status).json({ error: error.message });
      } else {
        res.status(500).json({ error: "Internal server error" });
      }
    }
  }
);

export const deleteDiaryEntry = asyncHandler(
  async (req: AuthRequest, res: Response) => {
    try {
      const { entryId } = req.params;

      // Check if diary entry exists and user owns it
      const existingEntry = await client.send(
        new GetCommand({
          TableName: DIARY_TABLE,
          Key: { entry_id: entryId },
        })
      );

      if (!existingEntry.Item) {
        return res.status(404).json({ error: "Diary entry not found" });
      }

      if (existingEntry.Item.user_id !== req.user!.sub) {
        return res
          .status(403)
          .json({ error: "Not authorized to delete this diary entry" });
      }

      await client.send(
        new DeleteItemCommand({
          TableName: DIARY_TABLE,
          Key: marshall({ entry_id: entryId }),
        })
      );

      res.json({ message: "Diary entry deleted successfully" });
    } catch (error: any) {
      console.error("Delete diary entry error:", error);
      res.status(500).json({ error: "Internal server error" });
    }
  }
);

export const getUserDiary = asyncHandler(
  async (req: Request, res: Response) => {
    try {
      const { userId } = req.params;
      const { year, month, limit = 20, offset = 0 } = req.query;

      let entries = await itemsByFilter(
        client,
        { user_id: userId },
        DIARY_TABLE,
        "equals"
      );

      // Apply date filters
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

      // Enhance entries with project details
      const enhancedEntries = await Promise.all(
        paginatedEntries.map(async (entry: DiaryEntry) => {
          const enhancedEntry = { ...entry };

          let project;
          // Get project details
          try {
            const projectResult = await client.send(
              new GetCommand({
                TableName: PROJECTS_TABLE,
                Key: { project_id: entry.project_id },
              })
            );
            if (projectResult.Item) {
              let project = projectResult.Item;
              if (project.cover_image) {
                project.cover_image = await getSignedImage(s3Client, project.cover_image.key);
              }
            }
          } catch (error) {
            console.error("Error fetching project for diary entry:", error);
          }

          return { ...enhancedEntry, project };
        })
      );

      res.json({
        entries: enhancedEntries,
        total: entries.length,
        has_more: endIndex < entries.length,
      });
    } catch (error: any) {
      console.error("Get user diary error:", error);
      res.status(500).json({ error: "Internal server error" });
    }
  }
);

export const getDiaryStats = asyncHandler(
  async (req: Request, res: Response) => {
    try {
      const { userId } = req.params;
      const { year } = req.query;

      let entries = await itemsByFilter(
        client,
        { user_id: userId },
        DIARY_TABLE,
        "equals"
      );

      // Filter by year if provided
      if (year) {
        entries = entries.filter(
          (entry: DiaryEntry) =>
            new Date(entry.entry_date).getFullYear() ===
            parseInt(year as string)
        );
      }

      // Calculate statistics
      const totalEntries = entries.length;
      const totalRewatches = entries.filter(
        (entry: DiaryEntry) => entry.is_rewatch
      ).length;
      const entriesWithRatings = entries.filter(
        (entry: DiaryEntry) => entry.rating
      );
      const averageRating =
        entriesWithRatings.length > 0
          ? entriesWithRatings.reduce(
              (sum: number, entry: DiaryEntry) => sum + (entry.rating || 0),
              0
            ) / entriesWithRatings.length
          : 0;

      // Get monthly breakdown
      const monthlyBreakdown = entries.reduce(
        (acc: Record<string, number>, entry: DiaryEntry) => {
          const month = new Date(entry.entry_date)
            .toISOString()
            .substring(0, 7); // YYYY-MM format
          acc[month] = (acc[month] || 0) + 1;
          return acc;
        },
        {}
      );

      res.json({
        totalEntries,
        totalRewatches,
        averageRating: Math.round(averageRating * 10) / 10,
        monthlyBreakdown,
      });
    } catch (error: any) {
      console.error("Get diary stats error:", error);
      res.status(500).json({ error: "Internal server error" });
    }
  }
);
