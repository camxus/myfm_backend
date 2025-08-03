import { Request, Response } from "express";
import { v4 as uuidv4 } from "uuid";
import { DynamoDBClient, DeleteItemCommand } from "@aws-sdk/client-dynamodb";
import { GetCommand, PutCommand } from "@aws-sdk/lib-dynamodb";
import { marshall } from "@aws-sdk/util-dynamodb";
import { Share } from "../types";
import { asyncHandler } from "../middleware/asyncHandler";
import { validationErrorHandler } from "../middleware/errorMiddleware";
import { createShareSchema } from "../utils/validation/shareValidation";
import { scanItems, updateItem } from "../utils/dynamoDB";
import { getSignedImage } from "../utils/s3";
import jwt from "jsonwebtoken";
import { S3Client } from "@aws-sdk/client-s3";

const client = new DynamoDBClient({ region: process.env.AWS_REGION_CODE });
const s3Client = new S3Client({ region: process.env.AWS_REGION_CODE });
const SHARES_TABLE = "Shares";
const USERS_TABLE = "Users";
const PROJECTS_TABLE = "Projects";
const ARTISTS_TABLE = "Projects";

// Share a project with a user
export const shareProject = asyncHandler(
  async (req: Request, res: Response) => {
    try {
      const { error, value } = createShareSchema.validate(req.body);
      if (error) throw validationErrorHandler(error);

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

      const fromUserId = decoded.sub;
      const { project_id, to_user_id, message } = value;

      // Check if project exists
      const projectResult = await client.send(
        new GetCommand({
          TableName: PROJECTS_TABLE,
          Key: { project_id },
        })
      );

      if (!projectResult.Item) {
        return res.status(404).json({ error: "Project not found" });
      }

      // Check if target user exists
      const userResult = await client.send(
        new GetCommand({
          TableName: USERS_TABLE,
          Key: { user_id: to_user_id },
        })
      );

      if (!userResult.Item) {
        return res.status(404).json({ error: "Target user not found" });
      }

      // Check if user is trying to share with themselves
      if (fromUserId === to_user_id) {
        return res.status(400).json({ error: "Cannot share with yourself" });
      }

      // Check if already shared this project to this user
      const existingShares = await scanItems(
        client,
        { from_user_id: fromUserId, to_user_id, project_id },
        SHARES_TABLE,
        "equals"
      );

      if (existingShares && existingShares.length > 0) {
        return res
          .status(400)
          .json({ error: "Project already shared with this user" });
      }

      // Create share
      const share: Share = {
        share_id: uuidv4(),
        from_user_id: fromUserId,
        to_user_id,
        project_id,
        message: message || null,
        created_at: new Date().toISOString(),
      };

      await client.send(
        new PutCommand({
          TableName: SHARES_TABLE,
          Item: share,
        })
      );

      res.status(201).json({
        message: "Project shared successfully",
        share,
      });
    } catch (error: any) {
      console.error("Share project error:", error);
      if (error.status) {
        res.status(error.status).json({ error: error.message });
      } else {
        res.status(500).json({ error: "Internal server error" });
      }
    }
  }
);

// Get shares received by user
export const getReceivedShares = asyncHandler(
  async (req: Request, res: Response) => {
    try {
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
      const { limit = 20, offset = 0, unread_only } = req.query;

      let shares = await scanItems(
        client,
        { to_user_id: userId },
        SHARES_TABLE,
        "equals"
      );

      // Sort by creation date (newest first)
      shares.sort(
        (a: Share, b: Share) =>
          new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
      );

      // Apply pagination
      const startIndex = parseInt(offset as string);
      const endIndex = startIndex + parseInt(limit as string);
      const paginatedShares = shares.slice(startIndex, endIndex);

      // Enhance shares with user and project details
      const enhancedShares = await Promise.all(
        paginatedShares.map(async (share: Share) => {
          const enhancedShare = { ...share };
          let from_user, project;

          // Get sender details
          try {
            const senderResult = await client.send(
              new GetCommand({
                TableName: USERS_TABLE,
                Key: { user_id: share.from_user_id },
              })
            );
            if (senderResult.Item) {
              from_user = senderResult.Item;
              if (from_user.avatar_url) {
                from_user.avatar_url = await getSignedImage(
                  s3Client,
                  from_user.avatar_url.key
                );
              }
              // Remove sensitive information
              delete from_user.email;
            }
          } catch (error) {
            console.error("Error fetching sender for share:", error);
          }

          // Get project details
          try {
            const projectResult = await client.send(
              new GetCommand({
                TableName: PROJECTS_TABLE,
                Key: { project_id: share.project_id },
              })
            );
            if (projectResult.Item) {
              let project = projectResult.Item;
              const artistResult = await client.send(
                new GetCommand({
                  TableName: ARTISTS_TABLE,
                  Key: { artist_id: project.artist_id },
                })
              );
              if (project.cover_image) {
                project.cover_image = await getSignedImage(s3Client, project.cover_image.key);
              }
              project.artist = artistResult.Item
            }
          } catch (error) {
            console.error("Error fetching project for share:", error);
          }

          return { ...enhancedShare, project, from_user };
        })
      );

      res.json({
        shares: enhancedShares,
        total: shares.length,
        has_more: endIndex < shares.length,
      });
    } catch (error: any) {
      console.error("Get received shares error:", error);
      res.status(500).json({ error: "Internal server error" });
    }
  }
);

// Get shares sent by user
export const getSentShares = asyncHandler(
  async (req: Request, res: Response) => {
    try {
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
      const { limit = 20, offset = 0 } = req.query;

      const shares = await scanItems(
        client,
        { from_user_id: userId },
        SHARES_TABLE,
        "equals"
      );

      // Sort by creation date (newest first)
      shares.sort(
        (a: Share, b: Share) =>
          new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
      );

      // Apply pagination
      const startIndex = parseInt(offset as string);
      const endIndex = startIndex + parseInt(limit as string);
      const paginatedShares = shares.slice(startIndex, endIndex);

      // Enhance shares with recipient and project details
      const enhancedShares = await Promise.all(
        paginatedShares.map(async (share: Share) => {
          const enhancedShare = { ...share };
          let to_user, project;

          // Get recipient details
          try {
            const recipientResult = await client.send(
              new GetCommand({
                TableName: USERS_TABLE,
                Key: { user_id: share.to_user_id },
              })
            );
            if (recipientResult.Item) {
              to_user = recipientResult.Item;
              if (to_user.avatar_url) {
                to_user.avatar_url = await getSignedImage(s3Client, to_user.avatar_url.key);
              }
              // Remove sensitive information
              delete to_user.email;
            }
          } catch (error) {
            console.error("Error fetching recipient for share:", error);
          }

          // Get project details
          try {
            const projectResult = await client.send(
              new GetCommand({
                TableName: PROJECTS_TABLE,
                Key: { project_id: share.project_id },
              })
            );
            if (projectResult.Item) {
              project = projectResult.Item;
              if (project.cover_image) {
                project = await getSignedImage(
                  s3Client,
                  project.cover_image.key
                );
              }
            }
          } catch (error) {
            console.error("Error fetching project for share:", error);
          }

          return { ...enhancedShare, to_user, project };
        })
      );

      res.json({
        shares: enhancedShares,
        total: shares.length,
        has_more: endIndex < shares.length,
      });
    } catch (error: any) {
      console.error("Get sent shares error:", error);
      res.status(500).json({ error: "Internal server error" });
    }
  }
);

// Mark share as read
export const markShareAsRead = asyncHandler(
  async (req: Request, res: Response) => {
    try {
      const { shareId } = req.params;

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

      // Check if share exists and user is the recipient
      const shareResult = await client.send(
        new GetCommand({
          TableName: SHARES_TABLE,
          Key: { share_id: shareId },
        })
      );

      if (!shareResult.Item) {
        return res.status(404).json({ error: "Share not found" });
      }

      if (shareResult.Item.to_user_id !== userId) {
        return res
          .status(403)
          .json({ error: "Not authorized to mark this share as read" });
      }

      // Update share to mark as read
      const updatedShare = await updateItem(
        client,
        {
          share_id: shareId,
          read_at: new Date().toISOString(),
        },
        SHARES_TABLE,
        "share_id"
      );

      res.json({
        message: "Share marked as read",
        share: updatedShare,
      });
    } catch (error: any) {
      console.error("Mark share as read error:", error);
      res.status(500).json({ error: "Internal server error" });
    }
  }
);

// Delete a share
export const deleteShare = asyncHandler(async (req: Request, res: Response) => {
  try {
    const { shareId } = req.params;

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

    // Check if share exists and user is either sender or recipient
    const shareResult = await client.send(
      new GetCommand({
        TableName: SHARES_TABLE,
        Key: { share_id: shareId },
      })
    );

    if (!shareResult.Item) {
      return res.status(404).json({ error: "Share not found" });
    }

    if (
      shareResult.Item.from_user_id !== userId &&
      shareResult.Item.to_user_id !== userId
    ) {
      return res
        .status(403)
        .json({ error: "Not authorized to delete this share" });
    }

    // Delete share
    await client.send(
      new DeleteItemCommand({
        TableName: SHARES_TABLE,
        Key: marshall({ share_id: shareId }),
      })
    );

    res.json({ message: "Share deleted successfully" });
  } catch (error: any) {
    console.error("Delete share error:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Get share statistics for user
export const getShareStats = asyncHandler(
  async (req: Request, res: Response) => {
    try {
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

      // Get received shares
      const receivedShares = await scanItems(
        client,
        { to_user_id: userId },
        SHARES_TABLE,
        "equals"
      );

      // Get sent shares
      const sentShares = await scanItems(
        client,
        { from_user_id: userId },
        SHARES_TABLE,
        "equals"
      );

      const stats = {
        received: receivedShares.length,
        sent: sentShares.length,
      };

      res.json(stats);
    } catch (error: any) {
      console.error("Get share stats error:", error);
      res.status(500).json({ error: "Internal server error" });
    }
  }
);
