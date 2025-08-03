import { Request, Response } from "express";
import { v4 as uuidv4 } from "uuid";
import {
  DynamoDBClient,
  DeleteItemCommand,
  ScanCommand,
} from "@aws-sdk/client-dynamodb";
import { GetCommand, PutCommand } from "@aws-sdk/lib-dynamodb";
import { asyncHandler } from "../middleware/asyncHandler";
import { updateItem, scanItems, getAllItems } from "../utils/dynamoDB";
import { getSignedImage } from "../utils/s3";
import { S3Client } from "@aws-sdk/client-s3";
import {
  Comment,
  DiaryEntry,
  Follow,
  Like,
  MusicProject,
  Review,
  User,
} from "../types";
import jwt from "jsonwebtoken";
import axios from "axios";

const client = new DynamoDBClient({ region: process.env.AWS_REGION_CODE });
const s3Client = new S3Client({ region: process.env.AWS_REGION_CODE });
const DIARY_TABLE = "DiaryEntries";
const FOLLOWS_TABLE = "Follows";
const USERS_TABLE = "Users";
const REVIEWS_TABLE = "Reviews";
const COMMENTS_TABLE = "Comments";
const LIKES_TABLE = "Likes";
const PROJECTS_TABLE = "Projects";

export const getFriendsDiaryEntries = asyncHandler(
  async (req: Request, res: Response) => {
    try {
      const { project_id, year, month, limit = 20, offset = 0 } = req.query;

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

      const followingIds = (
        await scanItems<Follow>(
          client,
          { follower_id: userId },
          FOLLOWS_TABLE,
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

export const getFriendsActivity = asyncHandler(
  async (req: Request, res: Response) => {
    const { limit = 20, offset = 0 } = req.query;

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

    // Get all users the current user follows
    const followItems = await scanItems(
      client,
      { follower_id: userId },
      FOLLOWS_TABLE,
      "equals"
    );
    const followingIds = followItems.map((item: any) => item.following_id);

    const activities: any[] = [];

    // Cache to avoid fetching the same user multiple times
    const userCache: Record<string, any> = {};

    const reviewCache = new Map<string, any>();

    const projectCache = new Map<string, any>();

    // Helper to get enhanced user
    async function getEnhancedUser(user_id: string) {
      if (userCache[user_id]) return userCache[user_id];

      try {
        const userResult = await client.send(
          new GetCommand({
            TableName: USERS_TABLE,
            Key: { user_id },
          })
        );

        if (!userResult.Item) return null;
        const user = userResult.Item;

        if (user.avatar_url?.key) {
          user.avatar_url = await getSignedImage(s3Client, user.avatar_url.key);
        }

        // Remove sensitive info
        delete user.email;
        delete user.spotify;

        userCache[user_id] = user;
        return user;
      } catch (err) {
        console.error("Error fetching user:", err);
        return null;
      }
    }

    async function getEnhancedReview(review: Review) {
      const projectId = review.project_id;

      if (!projectId) {
        return review; // no project to enhance
      }

      // Try cache first
      let project = projectCache.get(projectId);
      if (!project) {
        try {
          const projectResult = await client.send(
            new GetCommand({
              TableName: PROJECTS_TABLE,
              Key: { project_id: projectId },
            })
          );

          if (projectResult.Item) {
            project = projectResult.Item;

            if (project.cover_image?.key) {
              project.cover_image = await getSignedImage(
                s3Client,
                project.cover_image.key
              );
            }

            // Cache the project for reuse
            projectCache.set(projectId, project);
          }
        } catch (error) {
          console.error("Error fetching project for review:", error);
        }
      }

      return {
        ...review,
        project,
      };
    }

    async function getEnhancedComment(comment: Comment) {
      const reviewId = comment.review_id;

      let review: Review;
      if (reviewId) {
        review = reviewCache.get(reviewId);
        if (!review) {
          try {
            const reviewResult = await client.send(
              new GetCommand({
                TableName: REVIEWS_TABLE,
                Key: { review_id: reviewId },
              })
            );
            if (reviewResult.Item) {
              review = await getEnhancedReview(reviewResult.Item as Review);

              reviewCache.set(reviewId, review);
            }
          } catch (error) {
            console.error("Error fetching project for comment:", error);
          }
        }
      }
    }

    async function getEnhancedLike(like: Like) {
      let project;
      let user;
      let review;
      let reviewUser;
      let comment;
      let commentUser;

      try {
        if (like.target_type === "review" && like.target_id) {
          // Fetch review to get project_id and user_id
          const reviewResult = await client.send(
            new GetCommand({
              TableName: REVIEWS_TABLE,
              Key: { review_id: like.target_id },
            })
          );

          if (!reviewResult.Item) {
            // No review found, return like as is
            return like;
          }
          review = reviewResult.Item as Review;

          // Fetch user and project in parallel
          const projectPromise = (async () => {
            if (!review.project_id) return undefined;
            let p = projectCache.get(review.project_id);
            if (p) return p;

            const projectResult = await client.send(
              new GetCommand({
                TableName: PROJECTS_TABLE,
                Key: { project_id: review.project_id },
              })
            );

            if (projectResult.Item) {
              p = projectResult.Item;
              if (p.cover_image?.key) {
                p.cover_image = await getSignedImage(
                  s3Client,
                  p.cover_image.key
                );
              }
              projectCache.set(review.project_id, p);
            }
            return p;
          })();

          const userPromise = getEnhancedUser(review.user_id);

          [project, user] = await Promise.all([projectPromise, userPromise]);
        } else if (like.target_type === "comment" && like.target_id) {
          // Fetch comment to get user_id and review_id
          const commentResult = await client.send(
            new GetCommand({
              TableName: COMMENTS_TABLE,
              Key: { comment_id: like.target_id },
            })
          );

          if (!commentResult.Item) {
            return like;
          }

          comment = commentResult.Item as Comment;

          // Fetch the review linked to this comment
          const reviewResult = await client.send(
            new GetCommand({
              TableName: REVIEWS_TABLE,
              Key: { review_id: comment.review_id },
            })
          );

          review = reviewResult.Item as Review;
          // Fetch user and project in parallel
          const projectPromise = (async () => {
            if (!review.project_id) return undefined;
            let p = projectCache.get(review.project_id);
            if (p) return p;

            const projectResult = await client.send(
              new GetCommand({
                TableName: PROJECTS_TABLE,
                Key: { project_id: review.project_id },
              })
            );

            if (projectResult.Item) {
              p = projectResult.Item;
              if (p.cover_image?.key) {
                p.cover_image = await getSignedImage(
                  s3Client,
                  p.cover_image.key
                );
              }
              projectCache.set(review.project_id, p);
            }
            return p;
          })();

          const commentUserPromise = getEnhancedUser(comment.comment_id);
          const reviewUserPromise = getEnhancedUser(review.user_id);

          [project, commentUser, reviewUser] = await Promise.all([
            projectPromise,
            commentUserPromise,
            reviewUserPromise,
          ]);
        } else {
          // Unknown target_type or missing target_id — just return like as-is
          return like;
        }
      } catch (error) {
        console.error("Error fetching data for like:", error);
      }

      return {
        ...like,
        review: { ...review, project, user },
        comment: {
          ...comment,
          review: { ...review, project, user: reviewUser },
          user: commentUser,
        },
      };
    }

    for (const fid of followingIds) {
      const enhancedUser = await getEnhancedUser(fid);

      // Get reviews
      const reviews = await scanItems<Review>(
        client,
        { user_id: fid },
        REVIEWS_TABLE,
        "equals"
      );
      for (const r of reviews) {
        // Fetch project details for this review
        activities.push({
          type: "review",
          created_at: r.created_at,
          user: enhancedUser,
          review: await getEnhancedReview(r),
        });
      }

      // Get comments
      const comments = await scanItems<Comment>(
        client,
        { user_id: fid },
        COMMENTS_TABLE,
        "equals"
      );
      for (const c of comments) {
        activities.push({
          type: "comment",
          created_at: c.created_at,
          user: enhancedUser,
          comment: await getEnhancedComment(c),
        });
      }

      // Get likes (only for reviews)
      const likes = await scanItems<Like>(
        client,
        { user_id: fid },
        LIKES_TABLE,
        "equals"
      );
      for (const l of likes) {
        if (l.target_type === "review") {
          activities.push({
            type: "like",
            created_at: l.created_at,
            user: enhancedUser,
            like: await getEnhancedLike(l),
          });
        }
      }
    }

    // Sort and paginate same as before
    activities.sort(
      (a, b) =>
        new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    );

    const start = parseInt(offset as string);
    const end = start + parseInt(limit as string);
    const paginated = activities.slice(start, end);

    res.json({
      activities: paginated,
      total: activities.length,
      has_more: end < activities.length,
    });
  }
);

export const getFriendsCurrentlyPlaying = asyncHandler(
  async (req: Request, res: Response) => {
    // auth
    const authHeader = req.headers.authorization;
    if (!authHeader?.startsWith("Bearer ")) {
      return res.status(401).json({ message: "Missing or malformed token" });
    }
    const token = authHeader.split(" ")[1];
    const decoded = jwt.decode(token) as { sub?: string } | null;
    if (!decoded?.sub) {
      return res.status(401).json({ message: "Invalid token payload" });
    }
    const currentUserId = decoded.sub;

    // fetch followers and followings
    const followerIds = (
      await scanItems<Follow>(
        client,
        { following_id: currentUserId },
        FOLLOWS_TABLE,
        "equals"
      )
    ).map((f) => f.follower_id);
    const followingIds = (
      await scanItems<Follow>(
        client,
        { follower_id: currentUserId },
        FOLLOWS_TABLE,
        "equals"
      )
    ).map((f) => f.following_id);

    const friendIds = followerIds.filter((id) =>
      followingIds.find((i) => i === id)
    );

    const results: any[] = [];

    await Promise.all(
      friendIds.map(async (friendId) => {
        try {
          // Get friend's Spotify token
          const u = await client.send(
            new GetCommand({
              TableName: USERS_TABLE,
              Key: { user_id: friendId },
            })
          );

          const userItem = u.Item as User;
          if (!userItem?.spotify?.access_token) return;

          // Request Spotify currently playing
          const playback = await axios.get(
            "https://api.spotify.com/v1/me/player/currently-playing",
            {
              headers: {
                Authorization: `Bearer ${userItem.spotify.access_token}`,
              },
            }
          );

          const item = playback.data?.item;
          if (!item) return;

          results.push({
            user_id: friendId,
            is_playing: playback.data.is_playing,
            track_name: item.name,
            artist_name: item.artists.map((a: any) => a.name).join(", "),
            album_name: item.album.name,
            album_art_url: item.album.images?.[0]?.url || null,
            spotify_url: item.external_urls.spotify,
            progress_ms: playback.data.progress_ms,
            duration_ms: item.duration_ms,
          });
        } catch (err) {
          console.error(`Failed for friend ${friendId}`, err);
        }
      })
    );

    res.json({ friends: results });
  }
);
