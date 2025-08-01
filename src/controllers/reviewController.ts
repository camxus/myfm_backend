import { Request, Response } from "express";
import { v4 as uuidv4 } from "uuid";
import { DynamoDBClient, DeleteItemCommand } from "@aws-sdk/client-dynamodb";
import { GetCommand, PutCommand } from "@aws-sdk/lib-dynamodb";
import { marshall } from "@aws-sdk/util-dynamodb";
import { Rating, Review } from "../types";
import { AuthRequest } from "../middleware/auth";
import { asyncHandler } from "../middleware/asyncHandler";
import { validationErrorHandler } from "../middleware/errorMiddleware";
import {
  createReviewSchema,
  updateReviewSchema,
} from "../utils/validation/reviewValidation";
import { updateItem, itemsByFilter, getAllItems } from "../utils/dynamoDB";
import { getSignedImage } from "../utils/s3";
import { S3Client } from "@aws-sdk/client-s3";
import {
  createRating,
  handleCreateRating,
  handleUpdateRating,
  updateRating,
} from "./ratingsController";

const client = new DynamoDBClient({ region: process.env.AWS_REGION_CODE });
const s3Client = new S3Client({ region: process.env.AWS_REGION_CODE });
const REVIEWS_TABLE = "Reviews";
const USERS_TABLE = "Users";
const PROJECTS_TABLE = "Projects";

export const getReviews = asyncHandler(async (req: Request, res: Response) => {
  try {
    const { project_id, user_id } = req.query;

    let reviews = await getAllItems(client, REVIEWS_TABLE);

    if (project_id) {
      reviews = reviews.filter((r: Review) => r.project_id === project_id);
    }
    if (user_id) {
      reviews = reviews.filter((r: Review) => r.user_id === user_id);
    }

    // Sort by creation date (newest first)
    reviews.sort(
      (a: Review, b: Review) =>
        new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    );

    // Enhance reviews with user and project details including images
    const enhancedReviews = await Promise.all(
      reviews.map(async (review: Review) => {
        const enhancedReview = { ...review };
        let user, project;

        // Get user details
        try {
          const userResult = await client.send(
            new GetCommand({
              TableName: USERS_TABLE,
              Key: { user_id: review.user_id },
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
          }
        } catch (error) {
          console.error("Error fetching user for review:", error);
        }

        // Get project details
        try {
          const projectResult = await client.send(
            new GetCommand({
              TableName: PROJECTS_TABLE,
              Key: { project_id: review.project_id },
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
          }
        } catch (error) {
          console.error("Error fetching project for review:", error);
        }

        return { ...enhancedReview, user, project };
      })
    );

    res.json(enhancedReviews);
  } catch (error: any) {
    console.error("Get reviews error:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

export const getReview = asyncHandler(async (req: Request, res: Response) => {
  try {
    const { reviewId } = req.params;

    const result = await client.send(
      new GetCommand({
        TableName: REVIEWS_TABLE,
        Key: { review_id: reviewId },
      })
    );

    if (!result.Item) {
      return res.status(404).json({ error: "Review not found" });
    }

    let enhancedReview = { ...result.Item };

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
        enhancedReview.user = user;
      }
    } catch (error) {
      console.error("Error fetching user for review:", error);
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
        enhancedReview.project = project;
      }
    } catch (error) {
      console.error("Error fetching project for review:", error);
    }

    res.json(enhancedReview);
  } catch (error: any) {
    console.error("Get review error:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

export const createReview = asyncHandler(
  async (req: AuthRequest, res: Response) => {
    try {
      const { error, value } = createReviewSchema.validate(req.body);
      if (error) throw validationErrorHandler(error);

      const {
        project_id,
        rating: { rating },
        content,
      } = value;

      // Check if user already reviewed this project
      const existingReviews = await itemsByFilter(
        client,
        { project_id, user_id: req.user!.sub },
        REVIEWS_TABLE,
        "equals"
      );

      if (existingReviews && existingReviews.length > 0) {
        return res
          .status(400)
          .json({ error: "You have already reviewed this project" });
      }
      const createdRating = (await handleCreateRating(
        {
          ...req,
          body: {
            project_id: project_id,
            project_rating: rating.rating,
          },
        } as Request,
        res
      )) as Rating;

      const review: Review = {
        review_id: uuidv4(),
        project_id,
        user_id: req.user!.sub,
        content,
        rating: {
          rating_id: createdRating.rating_id,
          rating: createdRating.rating,
        },
        created_at: new Date().toISOString(),
      };

      await client.send(
        new PutCommand({
          TableName: REVIEWS_TABLE,
          Item: review,
        })
      );

      res.status(201).json(review);
    } catch (error: any) {
      console.error("Create review error:", error);
      if (error.status) {
        res.status(error.status).json({ error: error.message });
      } else {
        res.status(500).json({ error: "Internal server error" });
      }
    }
  }
);

export const updateReview = asyncHandler(
  async (req: AuthRequest, res: Response) => {
    try {
      const { reviewId } = req.params;
      const { error, value } = updateReviewSchema.validate(req.body);
      if (error) throw validationErrorHandler(error);

      // Check if review exists and user owns it
      const existingReview = await client.send(
        new GetCommand({
          TableName: REVIEWS_TABLE,
          Key: { review_id: reviewId },
        })
      );

      if (!existingReview.Item) {
        return res.status(404).json({ error: "Review not found" });
      }

      if (existingReview.Item.user_id !== req.user!.sub) {
        return res
          .status(403)
          .json({ error: "Not authorized to update this review" });
      }

      const updatedReview = (await updateItem(
        client,
        {
          ...value,
          review_id: reviewId,
          updated_at: new Date().toISOString(),
        },
        REVIEWS_TABLE,
        "review_id"
      )) as Review | undefined;

      handleUpdateRating(
        {
          ...req,
          body: {
            project_id: updatedReview?.project_id,
            ratingid: updatedReview?.rating?.rating_id,
            project_rating: value.rating,
          },
        } as Request,
        res
      );

      res.json(updatedReview);
    } catch (error: any) {
      console.error("Update review error:", error);
      if (error.status) {
        res.status(error.status).json({ error: error.message });
      } else {
        res.status(500).json({ error: "Internal server error" });
      }
    }
  }
);

export const deleteReview = asyncHandler(
  async (req: AuthRequest, res: Response) => {
    try {
      const { reviewId } = req.params;

      // Check if review exists and user owns it
      const existingReview = await client.send(
        new GetCommand({
          TableName: REVIEWS_TABLE,
          Key: { review_id: reviewId },
        })
      );

      if (!existingReview.Item) {
        return res.status(404).json({ error: "Review not found" });
      }

      if (existingReview.Item.user_id !== req.user!.sub) {
        return res
          .status(403)
          .json({ error: "Not authorized to delete this review" });
      }

      await client.send(
        new DeleteItemCommand({
          TableName: REVIEWS_TABLE,
          Key: marshall({ review_id: reviewId }),
        })
      );

      res.json({ message: "Review deleted successfully" });
    } catch (error: any) {
      console.error("Delete review error:", error);
      res.status(500).json({ error: "Internal server error" });
    }
  }
);

export const getUserReviews = asyncHandler(
  async (req: Request, res: Response) => {
    try {
      const { userId } = req.params;

      const reviews = await itemsByFilter(
        client,
        { user_id: userId },
        REVIEWS_TABLE,
        "equals"
      );

      // Sort by creation date (newest first)
      reviews.sort(
        (a: Review, b: Review) =>
          new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
      );

      // Enhance reviews with project details including images
      const enhancedReviews = await Promise.all(
        reviews.map(async (review: Review) => {
          const enhancedReview = { ...review };
          let user, project;

          // Get user details
          try {
            const userResult = await client.send(
              new GetCommand({
                TableName: USERS_TABLE,
                Key: { user_id: review.user_id },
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
            }
          } catch (error) {
            console.error("Error fetching user for review:", error);
          }

          // Get project details
          try {
            const projectResult = await client.send(
              new GetCommand({
                TableName: PROJECTS_TABLE,
                Key: { project_id: review.project_id },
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
            }
          } catch (error) {
            console.error("Error fetching project for review:", error);
          }

          return { ...enhancedReview, user, project };
        })
      );

      res.json(enhancedReviews);
    } catch (error: any) {
      console.error("Get user reviews error:", error);
      res.status(500).json({ error: "Internal server error" });
    }
  }
);
export const getProjectReviews = asyncHandler(
  async (req: Request, res: Response) => {
    try {
      const { projectId } = req.params;

      const reviews = await itemsByFilter(
        client,
        { project_id: projectId },
        REVIEWS_TABLE,
        "equals"
      );

      // Sort by creation date (newest first)
      reviews.sort(
        (a: Review, b: Review) =>
          new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
      );

      // Enhance reviews with project details including images
      const enhancedReviews = await Promise.all(
        reviews.map(async (review: Review) => {
          const enhancedReview = { ...review };
          let user, project;

          // Get user details
          try {
            const userResult = await client.send(
              new GetCommand({
                TableName: USERS_TABLE,
                Key: { user_id: review.user_id },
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
            }
          } catch (error) {
            console.error("Error fetching user for review:", error);
          }

          // Get project details
          try {
            const projectResult = await client.send(
              new GetCommand({
                TableName: PROJECTS_TABLE,
                Key: { project_id: review.project_id },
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
            }
          } catch (error) {
            console.error("Error fetching project for review:", error);
          }

          return { ...enhancedReview, user, project };
        })
      );

      res.json(enhancedReviews);
    } catch (error: any) {
      console.error("Get user reviews error:", error);
      res.status(500).json({ error: "Internal server error" });
    }
  }
);
