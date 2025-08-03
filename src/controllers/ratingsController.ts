import { Request, Response } from "express";
import { v4 as uuidv4 } from "uuid";
import { DynamoDBClient, DeleteItemCommand } from "@aws-sdk/client-dynamodb";
import { GetCommand, PutCommand } from "@aws-sdk/lib-dynamodb";
import { marshall } from "@aws-sdk/util-dynamodb";
import { Rating } from "../types";
import { AuthRequest } from "../middleware/auth";
import { asyncHandler } from "../middleware/asyncHandler";
import { validationErrorHandler } from "../middleware/errorMiddleware";
import {
  createRatingSchema,
  updateRatingSchema,
} from "../utils/validation/ratingValidation";
import { updateItem, scanItems, getAllItems } from "../utils/dynamoDB";
import { getSignedImage } from "../utils/s3";
import { S3Client } from "@aws-sdk/client-s3";

const client = new DynamoDBClient({ region: process.env.AWS_REGION_CODE });
const s3Client = new S3Client({ region: process.env.AWS_REGION_CODE });
const RATINGS_TABLE = "Ratings";
const USERS_TABLE = "Users";
const PROJECTS_TABLE = "Projects";

async function recalculateProjectRating(project_id: string) {
  const ratings = await scanItems<Rating>(
    client,
    { project_id },
    RATINGS_TABLE,
    "equals"
  );

  const totalRatings = ratings.length;
  const averageRating =
    totalRatings > 0
      ? ratings.reduce((sum: any, r: { rating: number }) => sum + r.rating, 0) /
        totalRatings
      : 0;

  await updateItem(
    client,
    {
      project_id,
      rating: Math.round(averageRating * 10) / 10,
      reviews: totalRatings,
      updated_at: new Date().toISOString(),
    },
    PROJECTS_TABLE,
    "project_id"
  );
}

export const getRatings = asyncHandler(async (req: Request, res: Response) => {
  try {
    const { target_id, user_id, rating, limit = 20, offset = 0 } = req.query;

    let ratings = await getAllItems(client, RATINGS_TABLE);

    // Apply filters
    ratings = ratings.filter((r: Rating) => r.target_id === target_id);

    if (user_id) {
      ratings = ratings.filter((r: Rating) => r.user_id === user_id);
    }
    if (rating) {
      ratings = ratings.filter(
        (r: Rating) => r.rating === parseInt(rating as string)
      );
    }

    // Sort by creation date (newest first)
    ratings.sort(
      (a: Rating, b: Rating) =>
        new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    );

    // Apply pagination
    const startIndex = parseInt(offset as string);
    const endIndex = startIndex + parseInt(limit as string);
    const paginatedRatings = ratings.slice(startIndex, endIndex);

    // Enhance ratings with user and project details including images
    const enhancedRatings = await Promise.all(
      paginatedRatings.map(async (rating: Rating) => {
        const enhancedRating = { ...rating };
        let user, project;

        // Get user details
        try {
          const userResult = await client.send(
            new GetCommand({
              TableName: USERS_TABLE,
              Key: { user_id: rating.user_id },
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
          console.error("Error fetching user for rating:", error);
        }

        // Get project details
        try {
          const projectResult = await client.send(
            new GetCommand({
              TableName: PROJECTS_TABLE,
              Key: { target_id: rating.target_id },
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
          console.error("Error fetching project for rating:", error);
        }

        return { ...enhancedRating, user, project };
      })
    );

    res.json({
      ratings: enhancedRatings,
      total: ratings.length,
      has_more: endIndex < ratings.length,
    });
  } catch (error: any) {
    console.error("Get ratings error:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

export const getRating = asyncHandler(async (req: Request, res: Response) => {
  try {
    const { ratingId } = req.params;

    const result = await client.send(
      new GetCommand({
        TableName: RATINGS_TABLE,
        Key: { rating_id: ratingId },
      })
    );

    if (!result.Item) {
      return res.status(404).json({ error: "Rating not found" });
    }

    let enhancedRating = { ...result.Item };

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
        enhancedRating.user = user;
      }
    } catch (error) {
      console.error("Error fetching user for rating:", error);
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
          project.cover_image = await getSignedImage(
            s3Client,
            project.cover_image.key
          );
        }
        enhancedRating.project = project;
      }
    } catch (error) {
      console.error("Error fetching project for rating:", error);
    }

    res.json(enhancedRating);
  } catch (error: any) {
    console.error("Get rating error:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

export const handleCreateRating = async (req: AuthRequest, res: Response) => {
  const { error, value } = createRatingSchema.validate(req.body);
  if (error) throw validationErrorHandler(error);

  const { target_id, rating, rating_type } = value;

  // Check if user already rated this project
  // const existingRatings = await scanItems(
  //   client,
  //   { target_id, user_id: req.user!.sub },
  //   RATINGS_TABLE,
  //   "equals"
  // );

  // if (existingRatings && existingRatings.length > 0) {
  //   return res
  //     .status(400)
  //     .json({ error: "You have already rated this project" });
  // }

  const newRating: Rating = {
    rating_id: uuidv4(),
    target_id,
    rating_type,
    user_id: req.user!.sub,
    rating,
    created_at: new Date().toISOString(),
  };

  await client.send(
    new PutCommand({
      TableName: RATINGS_TABLE,
      Item: newRating,
    })
  );

  if (newRating.rating_type === "project")
    await recalculateProjectRating(target_id);

  return newRating;
};

export const createRating = asyncHandler(
  async (req: AuthRequest, res: Response) => {
    try {
      const newRating = handleCreateRating(req, res);

      res.status(201).json(newRating);
    } catch (error: any) {
      console.error("Create rating error:", error);
      if (error.status) {
        res.status(error.status).json({ error: error.message });
      } else {
        res.status(500).json({ error: "Internal server error" });
      }
    }
  }
);

export const handleUpdateRating = async (req: AuthRequest, res: Response) => {
  const { ratingId } = req.params;
  const { error, value } = updateRatingSchema.validate(req.body);
  if (error) throw validationErrorHandler(error);

  // Check if rating exists and user owns it
  const existingRating = await client.send(
    new GetCommand({
      TableName: RATINGS_TABLE,
      Key: { rating_id: ratingId },
    })
  );

  if (!existingRating.Item) {
    return res.status(404).json({ error: "Rating not found" });
  }

  if (existingRating.Item.user_id !== req.user!.sub) {
    return res
      .status(403)
      .json({ error: "Not authorized to update this rating" });
  }

  const updatedRating = await updateItem(
    client,
    {
      ...value,
      rating_id: ratingId,
      updated_at: new Date().toISOString(),
    },
    RATINGS_TABLE,
    "rating_id"
  );

  await recalculateProjectRating(existingRating.Item.project_id);

  return updatedRating;
};
export const updateRating = asyncHandler(
  async (req: AuthRequest, res: Response) => {
    try {
      const updatedRating = handleUpdateRating(req, res);

      res.json(updatedRating);
    } catch (error: any) {
      console.error("Update rating error:", error);
      if (error.status) {
        res.status(error.status).json({ error: error.message });
      } else {
        res.status(500).json({ error: "Internal server error" });
      }
    }
  }
);

export const deleteRating = asyncHandler(
  async (req: AuthRequest, res: Response) => {
    try {
      const { ratingId } = req.params;

      // Check if rating exists and user owns it
      const existingRating = await client.send(
        new GetCommand({
          TableName: RATINGS_TABLE,
          Key: { rating_id: ratingId },
        })
      );

      if (!existingRating.Item) {
        return res.status(404).json({ error: "Rating not found" });
      }

      if (existingRating.Item.user_id !== req.user!.sub) {
        return res
          .status(403)
          .json({ error: "Not authorized to delete this rating" });
      }

      await client.send(
        new DeleteItemCommand({
          TableName: RATINGS_TABLE,
          Key: marshall({ rating_id: ratingId }),
        })
      );

      await recalculateProjectRating(existingRating.Item.project_id);

      res.json({ message: "Rating deleted successfully" });
    } catch (error: any) {
      console.error("Delete rating error:", error);
      res.status(500).json({ error: "Internal server error" });
    }
  }
);

export const getUserRatings = asyncHandler(
  async (req: Request, res: Response) => {
    try {
      const { userId } = req.params;
      const { limit = 20, offset = 0 } = req.query;

      const ratings = await scanItems<Rating>(
        client,
        { user_id: userId },
        RATINGS_TABLE,
        "equals"
      );

      // Sort by creation date (newest first)
      ratings.sort(
        (a: Rating, b: Rating) =>
          new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
      );

      // Apply pagination
      const startIndex = parseInt(offset as string);
      const endIndex = startIndex + parseInt(limit as string);
      const paginatedRatings = ratings.slice(startIndex, endIndex);

      // Enhance ratings with project details including images
      const enhancedRatings = await Promise.all(
        paginatedRatings.map(async (rating: Rating) => {
          const enhancedRating = { ...rating };
          let project;

          // Get project details
          try {
            if (rating.rating_type !== "project") return;

            const projectResult = await client.send(
              new GetCommand({
                TableName: PROJECTS_TABLE,
                Key: { project_id: rating.target_id },
              })
            );
            if (projectResult.Item) {
              let project = projectResult.Item;
              if (project.cover_image) {
                project.cover_image = await getSignedImage(
                  s3Client,
                  projectResult.Item.cover_image
                );
              }
            }
          } catch (error) {
            console.error("Error fetching project for rating:", error);
          }

          return { ...enhancedRating, project };
        })
      );

      res.json({
        ratings: enhancedRatings,
        total: ratings.length,
        has_more: endIndex < ratings.length,
      });
    } catch (error: any) {
      console.error("Get user ratings error:", error);
      res.status(500).json({ error: "Internal server error" });
    }
  }
);

export const getProjectRatings = asyncHandler(
  async (req: Request, res: Response) => {
    try {
      const { projectId } = req.params;
      const { limit = 20, offset = 0 } = req.query;

      const ratings = await scanItems<Rating>(
        client,
        { project_id: projectId },
        RATINGS_TABLE,
        "equals"
      );

      // Sort by creation date (newest first)
      ratings.sort(
        (a: Rating, b: Rating) =>
          new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
      );

      // Apply pagination
      const startIndex = parseInt(offset as string);
      const endIndex = startIndex + parseInt(limit as string);
      const paginatedRatings = ratings.slice(startIndex, endIndex);

      // Enhance ratings with user details including images
      const enhancedRatings = await Promise.all(
        paginatedRatings.map(async (rating: Rating) => {
          const enhancedRating = { ...rating };
          let user;
          // Get user details
          try {
            const userResult = await client.send(
              new GetCommand({
                TableName: USERS_TABLE,
                Key: { user_id: rating.user_id },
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
            console.error("Error fetching user for rating:", error);
          }

          return { ...enhancedRating, user };
        })
      );

      // Calculate average rating
      const totalRating = ratings.reduce(
        (sum: number, rating: Rating) => sum + rating.rating,
        0
      );
      const averageRating =
        ratings.length > 0 ? totalRating / ratings.length : 0;

      res.json({
        ratings: enhancedRatings,
        total: ratings.length,
        averageRating: Math.round(averageRating * 10) / 10,
        has_more: endIndex < ratings.length,
      });
    } catch (error: any) {
      console.error("Get project ratings error:", error);
      res.status(500).json({ error: "Internal server error" });
    }
  }
);

export const getRatingStats = asyncHandler(
  async (req: Request, res: Response) => {
    try {
      const { userId } = req.params;

      const ratings = await scanItems<Rating>(
        client,
        { user_id: userId },
        RATINGS_TABLE,
        "equals"
      );

      // Calculate statistics
      const totalRatings = ratings.length;
      const averageRating =
        totalRatings > 0
          ? ratings.reduce(
              (sum: number, rating: Rating) => sum + rating.rating,
              0
            ) / totalRatings
          : 0;

      // Rating distribution
      const ratingDistribution = ratings.reduce(
        (acc: Record<number, number>, rating: Rating) => {
          acc[rating.rating] = (acc[rating.rating] || 0) + 1;
          return acc;
        },
        {}
      );

      // Monthly breakdown
      const monthlyBreakdown = ratings.reduce(
        (acc: Record<string, number>, rating: Rating) => {
          const month = new Date(rating.created_at)
            .toISOString()
            .substring(0, 7); // YYYY-MM format
          acc[month] = (acc[month] || 0) + 1;
          return acc;
        },
        {}
      );

      res.json({
        totalRatings,
        averageRating: Math.round(averageRating * 10) / 10,
        ratingDistribution,
        monthlyBreakdown,
      });
    } catch (error: any) {
      console.error("Get rating stats error:", error);
      res.status(500).json({ error: "Internal server error" });
    }
  }
);
