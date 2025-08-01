import { Request, Response } from "express";
import {
  DynamoDBClient,
  GetItemCommand,
  DeleteItemCommand,
  ScanCommand,
  ScanCommandInput,
} from "@aws-sdk/client-dynamodb";
import { GetCommand, PutCommand } from "@aws-sdk/lib-dynamodb";
import { marshall, unmarshall } from "@aws-sdk/util-dynamodb";
import { AuthRequest } from "../middleware/auth";
import { asyncHandler } from "../middleware/asyncHandler";
import { validationErrorHandler } from "../middleware/errorMiddleware";
import { updateUserSchema } from "../utils/validation/profileValidation";
import {
  updateItem,
  itemsByFilter,
  getAllItems,
  queryItem,
} from "../utils/dynamoDB";
import { getSignedImage, saveItemImage } from "../utils/s3";
import { S3Client } from "@aws-sdk/client-s3";
import jwt from "jsonwebtoken";
import {
  Artist,
  Follow,
  MusicProject,
  Rating,
  S3Location,
  User,
} from "../types";

const client = new DynamoDBClient({ region: process.env.AWS_REGION_CODE });
const s3Client = new S3Client({ region: process.env.AWS_REGION_CODE });
const USERS_TABLE = "Users";
const REVIEWS_TABLE = "Reviews";
const FOLLOWS_TABLE = "Follows";
const RATINGS_TABLE = "Ratings";
const ARTISTS_TABLE = "Artists";
const PROJECTS_TABLE = "Projects";

// Helper function to get user statistics
const getUserStatistics = async (userId: string) => {
  try {
    // Get user's reviews count
    const reviews =
      (await itemsByFilter(
        client,
        { user_id: userId },
        REVIEWS_TABLE,
        "equals"
      )) || [];

    // Get user's followers count
    const followers: Follow[] =
      (await itemsByFilter(
        client,
        { following_id: userId },
        FOLLOWS_TABLE,
        "equals"
      )) || [];

    // Get user's following count
    const following: Follow[] =
      (await itemsByFilter(
        client,
        { follower_id: userId },
        FOLLOWS_TABLE,
        "equals"
      )) || [];

    return {
      followers: followers.length,
      following: following.length,
      review_count: reviews.length,
    };
  } catch (error) {
    console.error("Error getting user statistics:", error);
    return {
      followers: 0,
      following: 0,
      reviewCount: 0,
      favorite_projects: [],
      favorite_artists: [],
    };
  }
};
export const getProfile = asyncHandler(
  async (req: AuthRequest, res: Response) => {
    try {
      let targetUsername: string;

      if (req.params.username) {
        targetUsername = req.params.username;
      } else {
        // For /me endpoint, get user ID from token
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

        targetUsername = decoded.sub;
      }

      const result = await client.send(
        new GetCommand({
          TableName: USERS_TABLE,
          Key: { username: targetUsername },
        })
      );

      if (!result.Item) {
        return res.status(404).json({ error: "User not found" });
      }

      // Get signed URL for avatar if it exists
      let userWithAvatar = result.Item;
      if (result.Item.avatar_url) {
        userWithAvatar.avatar_url = await getSignedImage(
          s3Client,
          userWithAvatar.avatar_url.key
        );
      }

      // Get user statistics
      const stats = await getUserStatistics(result.Item.user_id);

      const favorite_projects = (
        await Promise.all(
          result.Item.favorite_projects.map(async (project_id: string) => {
            let [project]: MusicProject[] = await itemsByFilter(
              client,
              { project_id },
              PROJECTS_TABLE,
              "equals"
            );

            let [artist]: Artist[] = await itemsByFilter(
              client,
              { artist_id: project.artist_id },
              PROJECTS_TABLE,
              "equals"
            );

            await Promise.all([
              async () => {
                if (project?.cover_image) {
                  project.cover_image = await getSignedImage(
                    s3Client,
                    (project.cover_image as S3Location).key
                  );
                }
              },
              async () => {
                if (artist?.image) {
                  artist.image = await getSignedImage(
                    s3Client,
                    (artist.image as S3Location).key
                  );
                }
              },
            ]);

            return { ...project, artist };
          })
        )
      ).filter(Boolean);

      const favorite_artists = (
        await Promise.all(
          result.Item.favorite_artists.map(async (artist_id: string) => {
            const [artist] = await itemsByFilter(
              client,
              { artist_id },
              ARTISTS_TABLE,
              "equals"
            );

            if (artist?.cover_image) {
              artist.cover_image = await getSignedImage(
                s3Client,
                artist.cover_image.key
              );
            }

            return artist;
          })
        )
      ).filter(Boolean);

      // Format the response to match the expected structure
      const profileData = {
        user_id: userWithAvatar.user_id,
        username: userWithAvatar.username,
        email: userWithAvatar.email,
        first_name: userWithAvatar.first_name,
        last_name: userWithAvatar.last_name,
        avatar_url: userWithAvatar.avatar_url,
        bio: userWithAvatar.bio || "",
        followers: stats.followers,
        following: stats.following,
        reviewCount: stats.reviewCount,
        favorite_projects,
        favorite_artists,
        created_at: userWithAvatar.created_at,
        updated_at: userWithAvatar.updated_at,
      };

      // Remove sensitive information if viewing another user's profile
      const currentUserId = req.user?.sub;
      if (result.Item?.user_id !== currentUserId) {
        delete profileData.email;
        delete profileData.updated_at;
      }

      res.json(profileData);
    } catch (error: any) {
      console.error("Get profile error:", error);
      res.status(500).json({ error: "Internal server error" });
    }
  }
);

export const updateProfile = asyncHandler(
  async (req: AuthRequest, res: Response) => {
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

      const { error, value } = updateUserSchema.validate(req.body);
      if (error) throw validationErrorHandler(error);

      // Check if user exists
      const existingUser = await client.send(
        new GetCommand({
          TableName: USERS_TABLE,
          Key: { user_id: userId },
        })
      );

      if (!existingUser.Item) {
        return res.status(404).json({ error: "User not found" });
      }

      let updateData = { ...value };

      // Handle avatar upload if provided
      if (
        value.avatar_url &&
        typeof value.avatar_url === "string" &&
        value.avatar_url.startsWith("data:")
      ) {
        try {
          const avatarLocation = await saveItemImage(
            s3Client,
            value.avatar_url,
            `profile_images/${userId}.jpg`
          );
          updateData.avatar_url = avatarLocation;
        } catch (error) {
          console.error("Failed to save avatar image:", error);
          return res
            .status(400)
            .json({ error: "Failed to upload avatar image" });
        }
      }

      const updatedUser = await updateItem(
        client,
        {
          ...updateData,
          user_id: userId,
          updated_at: new Date().toISOString(),
        },
        USERS_TABLE,
        "user_id"
      );

      // Get signed URL for avatar if it exists
      let userWithAvatar = updatedUser;
      if (updatedUser?.avatar_url && userWithAvatar) {
        userWithAvatar.cover_image = await getSignedImage(
          s3Client,
          updatedUser.cover_image.key
        );
      }

      // Get updated statistics
      const stats = await getUserStatistics(userId);

      const favorite_projects = (
        await Promise.all(
          updatedUser?.Item.favorite_projects.map(
            async (project_id: string) => {
              const [project] = await itemsByFilter(
                client,
                { project_id },
                PROJECTS_TABLE,
                "equals"
              );

              if (project?.cover_image) {
                project.cover_image = await getSignedImage(
                  s3Client,
                  project.cover_image.key
                );
              }

              return project;
            }
          )
        )
      ).filter(Boolean);

      const favorite_artists = (
        await Promise.all(
          updatedUser?.Item.favorite_artists.map(async (artist_id: string) => {
            const [artist] = await itemsByFilter(
              client,
              { artist_id },
              ARTISTS_TABLE,
              "equals"
            );

            if (artist?.cover_image) {
              artist.cover_image = await getSignedImage(
                s3Client,
                artist.cover_image.key
              );
            }

            return artist;
          })
        )
      ).filter(Boolean);

      // Format the response
      const profileData = {
        user_id: userWithAvatar?.user_id,
        username: userWithAvatar?.username,
        email: userWithAvatar?.email,
        first_name: userWithAvatar?.first_name,
        last_name: userWithAvatar?.last_name,
        avatar_url: userWithAvatar?.avatar_url,
        bio: userWithAvatar?.bio || "",
        followers: stats.followers,
        following: stats.following,
        reviewCount: stats.reviewCount,
        favorite_projects: favorite_projects,
        favorite_artists: favorite_artists,
        created_at: userWithAvatar?.created_at,
        updated_at: userWithAvatar?.updated_at,
      };

      res.json(profileData);
    } catch (error: any) {
      console.error("Update profile error:", error);
      if (error.status) {
        res.status(error.status).json({ error: error.message });
      } else {
        res.status(500).json({ error: "Internal server error" });
      }
    }
  }
);

export const deleteProfile = asyncHandler(
  async (req: AuthRequest, res: Response) => {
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

      // Check if user exists
      const existingUser = await client.send(
        new GetCommand({
          TableName: USERS_TABLE,
          Key: { user_id: userId },
        })
      );

      if (!existingUser.Item) {
        return res.status(404).json({ error: "User not found" });
      }

      await client.send(
        new DeleteItemCommand({
          TableName: USERS_TABLE,
          Key: marshall({ user_id: userId }),
        })
      );

      res.json({ message: "Profile deleted successfully" });
    } catch (error: any) {
      console.error("Delete profile error:", error);
      res.status(500).json({ error: "Internal server error" });
    }
  }
);

export const getAllProfiles = asyncHandler(
  async (req: Request, res: Response) => {
    try {
      const { search, limit = 20, offset = 0 } = req.query;

      let users = await getAllItems(client, USERS_TABLE);

      // Apply search filter if provided
      if (search) {
        const searchTerm = (search as string).toLowerCase();
        users = users.filter(
          (user: any) =>
            user.username?.toLowerCase().includes(searchTerm) ||
            user.first_name?.toLowerCase().includes(searchTerm) ||
            user.last_name?.toLowerCase().includes(searchTerm)
        );
      }

      // Sort by creation date (newest first)
      users.sort(
        (a: any, b: any) =>
          new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
      );

      // Apply pagination
      const startIndex = parseInt(offset as string);
      const endIndex = startIndex + parseInt(limit as string);
      const paginatedUsers = users.slice(startIndex, endIndex);

      // Get signed URLs for avatars, statistics, and remove sensitive information
      const usersWithAvatars = await Promise.all(
        paginatedUsers.map(async (user: any) => {
          let userWithAvatar = { ...user };

          // Remove sensitive information
          delete userWithAvatar.email;
          delete userWithAvatar.updated_at;

          // Get signed URL for avatar if it exists
          if (user.avatar_url) {
            userWithAvatar.avatar_url.key = await getSignedImage(
              s3Client,
              userWithAvatar.avatar_url.key
            );
          }

          // Format the response
          return {
            id: userWithAvatar.user_id,
            username: userWithAvatar.username,
            first_name: userWithAvatar.first_name,
            last_name: userWithAvatar.last_name,
            avatar_url: userWithAvatar.avatar_url,
            bio: userWithAvatar.bio || "",
            created_at: userWithAvatar.created_at,
          };
        })
      );

      res.json({
        users: usersWithAvatars,
        total: users.length,
        has_more: endIndex < users.length,
      });
    } catch (error: any) {
      console.error("Get all profiles error:", error);
      res.status(500).json({ error: "Internal server error" });
    }
  }
);

export const searchProfiles = asyncHandler(
  async (req: Request, res: Response) => {
    try {
      const { search = "", limit = "20", offset = "0" } = req.query;

      // Normalize and prepare for case-insensitive search
      const q = (search as string).toLowerCase();

      const params: ScanCommandInput = {
        TableName: USERS_TABLE,
        Limit: parseInt(limit as string),
        // ExclusiveStartKey can be used for pagination (offset), but for simplicity we'll slice after scan
        FilterExpression:
          "contains(#username, :searchTerm) OR contains(#first_name, :searchTerm) OR contains(#last_name, :searchTerm)",
        ExpressionAttributeNames: {
          "#username": "username",
          "#first_name": "first_name",
          "#last_name": "last_name",
        },
        ExpressionAttributeValues: {
          ":searchTerm": { S: q },
        },
      };

      const result = await client.send(new ScanCommand(params));
      let users = result.Items || [];

      // Sort by creation date (newest first)
      users.sort(
        (a: any, b: any) =>
          new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
      );

      // Apply pagination manually (DynamoDB scan pagination uses ExclusiveStartKey, but offset is simpler here)
      const startIndex = parseInt(offset as string);
      const endIndex = startIndex + parseInt(limit as string);
      const paginatedUsers = users.slice(startIndex, endIndex);

      // Get signed URLs for avatars, remove sensitive info
      const usersWithAvatars = await Promise.all(
        paginatedUsers.map(async (user: any) => {
          let userWithAvatar = { ...user };

          delete userWithAvatar.email;
          delete userWithAvatar.updated_at;

          if (user.avatar_url?.key) {
            userWithAvatar.avatar_url.key = await getSignedImage(
              s3Client,
              userWithAvatar.avatar_url.key
            );
          }

          return {
            id: userWithAvatar.user_id,
            username: userWithAvatar.username,
            first_name: userWithAvatar.first_name,
            last_name: userWithAvatar.last_name,
            avatar_url: userWithAvatar.avatar_url,
            bio: userWithAvatar.bio || "",
            created_at: userWithAvatar.created_at,
          };
        })
      );

      res.json({
        users: usersWithAvatars,
        total: users.length,
        has_more: endIndex < users.length,
      });
    } catch (error: any) {
      console.error("Search profiles error:", error);
      res.status(500).json({ error: "Internal server error" });
    }
  }
);

export const getUserStats = asyncHandler(
  async (req: Request, res: Response) => {
    try {
      const { userId } = req.params;

      const stats = await getUserStatistics(userId);

      // Calculate average rating from reviews
      const reviews =
        (await itemsByFilter(
          client,
          { user_id: userId },
          REVIEWS_TABLE,
          "equals"
        )) || [];

      const totalRating = reviews.reduce(
        (sum: number, review: any) => sum + (review.rating || 0),
        0
      );
      const averageRating =
        reviews.length > 0 ? totalRating / reviews.length : 0;

      res.json({
        reviews_count: stats.reviewCount,
        followers_count: stats.followers,
        following_count: stats.following,
        avarage_rating: Math.round(averageRating * 10) / 10,
      });
    } catch (error: any) {
      console.error("Get user stats error:", error);
      res.status(500).json({ error: "Internal server error" });
    }
  }
);
