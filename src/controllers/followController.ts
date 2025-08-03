import { Request, Response } from "express";
import { v4 as uuidv4 } from "uuid";
import { DynamoDBClient, DeleteItemCommand } from "@aws-sdk/client-dynamodb";
import { GetCommand, PutCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { marshall } from "@aws-sdk/util-dynamodb";
import { DiaryEntry, Follow } from "../types";
import { AuthRequest } from "../middleware/auth";
import { asyncHandler } from "../middleware/asyncHandler";
import { scanItems, getAllItems } from "../utils/dynamoDB";
import { getSignedImage } from "../utils/s3";
import jwt from "jsonwebtoken";
import { S3Client } from "@aws-sdk/client-s3";

const client = new DynamoDBClient({ region: process.env.AWS_REGION_CODE });
const s3Client = new S3Client({ region: process.env.AWS_REGION_CODE });
const FOLLOWS_TABLE = "Follows";
const USERS_TABLE = "Users";
const DIARY_TABLE = "DiaryEntries";
const FOLLOW_TBALE = "Follows";
const PROJECTS_TABLE = "Projects";

export const getRecentDiaryEntries = asyncHandler(
  async (req: Request, res: Response) => {
    try {
      // Extract user ID from auth token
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
      const followingIds = (
        await scanItems<Follow>(
          client,
          { follower_id: userId },
          FOLLOW_TBALE,
          "equals"
        )
      ).map((f) => f.following_id);

      let entries = (
        await Promise.all(
          followingIds.map((user_id: string) =>
            scanItems<DiaryEntry>(client, { user_id }, DIARY_TABLE, "equals")
          )
        )
      ).flat();

      // Sort by entry date (newest first)
      entries.sort(
        (a: DiaryEntry, b: DiaryEntry) =>
          new Date(b.entry_date).getTime() - new Date(a.entry_date).getTime()
      );

      // Apply pagination
      // Enhance entries with user and project details
      const enhancedEntries = await Promise.all(
        entries.map(async (entry: DiaryEntry) => {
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
      });

      res.json(enhancedEntries);
    } catch (error: any) {
      console.error("Get recent diary entries error:", error);
      res.status(500).json({ error: "Internal server error" });
    }
  }
);

export const getMutualFollows = asyncHandler(
  async (req: AuthRequest, res: Response) => {
    try {
      const { userId } = req.params;
      const currentUserId = req.user!.sub;

      if (userId === currentUserId) {
        return res
          .status(400)
          .json({ error: "Cannot get mutual follows with yourself" });
      }

      // Get users that current user follows
      const currentUserFollowing = await scanItems<Follow>(
        client,
        { follower_id: currentUserId },
        FOLLOWS_TABLE,
        "equals"
      );

      // Get users that target user follows
      const targetUserFollowing = await scanItems<Follow>(
        client,
        { follower_id: userId },
        FOLLOWS_TABLE,
        "equals"
      );

      // Find mutual follows
      const currentFollowingIds = new Set(
        currentUserFollowing.map((f: Follow) => f.following_id)
      );

      const mutualFollowIds = targetUserFollowing
        .filter((f: Follow) => currentFollowingIds.has(f.following_id))
        .map((f: Follow) => f.following_id);

      // Get user details for mutual follows
      const mutualFollowPromises = mutualFollowIds.map(
        async (followId: string) => {
          const userResult = await client.send(
            new GetCommand({
              TableName: USERS_TABLE,
              Key: { user_id: followId },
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

            return user;
          }
          return null;
        }
      );

      const mutualFollows = (await Promise.all(mutualFollowPromises)).filter(
        Boolean
      );

      res.json(mutualFollows);
    } catch (error: any) {
      console.error("Get mutual follows error:", error);
      res.status(500).json({ error: "Internal server error" });
    }
  }
);

export const followUser = asyncHandler(
  async (req: AuthRequest, res: Response) => {
    try {
      const { userId } = req.params;

      if (userId === req.user!.sub) {
        return res.status(400).json({ error: "Cannot follow yourself" });
      }

      // Check if target user exists
      const targetUserResult = await client.send(
        new GetCommand({
          TableName: USERS_TABLE,
          Key: { user_id: userId },
        })
      );

      if (!targetUserResult.Item) {
        return res.status(404).json({ error: "User not found" });
      }

      // Check if already following
      const existingFollows = await scanItems(
        client,
        { follower_id: req.user!.sub, following_id: userId },
        FOLLOWS_TABLE,
        "equals"
      );

      if (existingFollows && existingFollows.length > 0) {
        return res.status(400).json({ error: "Already following this user" });
      }

      const follow: Follow = {
        follow_id: uuidv4(),
        follower_id: req.user!.sub,
        following_id: userId,
        created_at: new Date().toISOString(),
      };

      await client.send(
        new PutCommand({
          TableName: FOLLOWS_TABLE,
          Item: follow,
        })
      );

      // Update follower's following count
      const currentUserResult = await client.send(
        new GetCommand({
          TableName: USERS_TABLE,
          Key: { user_id: req.user!.sub },
        })
      );

      if (currentUserResult.Item) {
        const currentFollowing = currentUserResult.Item.following || 0;
        await client.send(
          new UpdateCommand({
            TableName: USERS_TABLE,
            Key: { user_id: req.user!.sub },
            UpdateExpression:
              "SET following = :following, updated_at = :updated_at",
            ExpressionAttributeValues: {
              ":following": currentFollowing + 1,
              ":updated_at": new Date().toISOString(),
            },
          })
        );
      }

      // Update target user's followers count
      const currentFollowers = targetUserResult.Item.followers || 0;
      await client.send(
        new UpdateCommand({
          TableName: USERS_TABLE,
          Key: { user_id: userId },
          UpdateExpression:
            "SET followers = :followers, updated_at = :updated_at",
          ExpressionAttributeValues: {
            ":followers": currentFollowers + 1,
            ":updated_at": new Date().toISOString(),
          },
        })
      );
      res.status(201).json(follow);
    } catch (error: any) {
      console.error("Follow user error:", error);
      res.status(500).json({ error: "Internal server error" });
    }
  }
);

export const unfollowUser = asyncHandler(
  async (req: AuthRequest, res: Response) => {
    try {
      const { userId } = req.params;

      const existingFollows = await scanItems<Follow>(
        client,
        { follower_id: req.user!.sub, following_id: userId },
        FOLLOWS_TABLE,
        "equals"
      );

      if (!existingFollows || existingFollows.length === 0) {
        return res.status(404).json({ error: "Not following this user" });
      }

      const followToDelete = existingFollows[0];

      await client.send(
        new DeleteItemCommand({
          TableName: FOLLOWS_TABLE,
          Key: marshall({ follow_id: followToDelete.follow_id }),
        })
      );

      // Update follower's following count
      const currentUserResult = await client.send(
        new GetCommand({
          TableName: USERS_TABLE,
          Key: { user_id: req.user!.sub },
        })
      );

      if (currentUserResult.Item) {
        const currentFollowing = currentUserResult.Item.following || 0;
        const newFollowing = Math.max(0, currentFollowing - 1);
        await client.send(
          new UpdateCommand({
            TableName: USERS_TABLE,
            Key: { user_id: req.user!.sub },
            UpdateExpression:
              "SET following = :following, updated_at = :updated_at",
            ExpressionAttributeValues: {
              ":following": newFollowing,
              ":updated_at": new Date().toISOString(),
            },
          })
        );
      }

      // Update target user's followers count
      const targetUserResult = await client.send(
        new GetCommand({
          TableName: USERS_TABLE,
          Key: { user_id: userId },
        })
      );

      if (targetUserResult.Item) {
        const currentFollowers = targetUserResult.Item.followers || 0;
        const newFollowers = Math.max(0, currentFollowers - 1);
        await client.send(
          new UpdateCommand({
            TableName: USERS_TABLE,
            Key: { user_id: userId },
            UpdateExpression:
              "SET followers = :followers, updated_at = :updated_at",
            ExpressionAttributeValues: {
              ":followers": newFollowers,
              ":updated_at": new Date().toISOString(),
            },
          })
        );
      }
      res.json({ message: "Unfollowed successfully", user_id: userId });
    } catch (error: any) {
      console.error("Unfollow user error:", error);
      res.status(500).json({ error: "Internal server error" });
    }
  }
);

export const getFollowers = asyncHandler(
  async (req: Request, res: Response) => {
    try {
      const { userId } = req.params;

      const follows = await scanItems<Follow>(
        client,
        { following_id: userId },
        FOLLOWS_TABLE,
        "equals"
      );

      // Get user details for each follower
      const followerPromises = follows.map(async (follow) => {
        const userResult = await client.send(
          new GetCommand({
            TableName: USERS_TABLE,
            Key: { user_id: follow.follower_id },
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
          return user;
        }
        return null;
      });

      const followers = await Promise.all(followerPromises);
      res.json(followers.filter(Boolean));
    } catch (error: any) {
      console.error("Get followers error:", error);
      res.status(500).json({ error: "Internal server error" });
    }
  }
);

export const getFollowing = asyncHandler(
  async (req: Request, res: Response) => {
    try {
      const { userId } = req.params;

      const follows = await scanItems<Follow>(
        client,
        { follower_id: userId },
        FOLLOWS_TABLE,
        "equals"
      );

      // Get user details for each following
      const followingPromises = follows.map(async (follow) => {
        const userResult = await client.send(
          new GetCommand({
            TableName: USERS_TABLE,
            Key: { user_id: follow.following_id },
          })
        );
        if (userResult.Item) {
          let user = userResult.Item;
          if (user.avatar_url) {
            user.avatar_url = await getSignedImage(s3Client, user.avatar_url);
          }
          // Remove sensitive information
          delete user.email;
          return user;
        }
        return null;
      });

      const following = await Promise.all(followingPromises);
      res.json(following.filter(Boolean));
    } catch (error: any) {
      console.error("Get following error:", error);
      res.status(500).json({ error: "Internal server error" });
    }
  }
);

export const getFollowStatus = asyncHandler(
  async (req: AuthRequest, res: Response) => {
    try {
      const { userId } = req.params;

      const followResult = await client.send(
        new GetCommand({
          TableName: FOLLOWS_TABLE,
          Key: {
            follower_id: req.user!.sub,
            following_id: userId,
          },
        })
      );

      // If item exists, user is following
      const isFollowing = !!followResult.Item;

      res.json({ following: isFollowing });
    } catch (error: any) {
      console.error("Get follow status error:", error);
      res.status(500).json({ error: "Internal server error" });
    }
  }
);
