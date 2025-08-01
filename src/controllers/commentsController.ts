import { Request, Response } from "express";
import { v4 as uuidv4 } from "uuid";
import { DynamoDBClient, DeleteItemCommand } from "@aws-sdk/client-dynamodb";
import { GetCommand, PutCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { marshall } from "@aws-sdk/util-dynamodb";
import { Comment } from "../types";
import { asyncHandler } from "../middleware/asyncHandler";
import { validationErrorHandler } from "../middleware/errorMiddleware";
import {
  createCommentSchema,
  updateCommentSchema,
} from "../utils/validation/commentValidation";
import { updateItem, itemsByFilter } from "../utils/dynamoDB";
import { getSignedImage } from "../utils/s3";
import jwt from "jsonwebtoken";
import { S3Client } from "@aws-sdk/client-s3";

const client = new DynamoDBClient({ region: process.env.AWS_REGION_CODE });
const s3Client = new S3Client({ region: process.env.AWS_REGION_CODE });
const COMMENTS_TABLE = "Comments";
const USERS_TABLE = "Users";
const REVIEWS_TABLE = "Reviews";

export const getComments = asyncHandler(async (req: Request, res: Response) => {
  try {
    const { reviewId } = req.params;
    const { limit = 20, offset = 0 } = req.query;

    const comments = await itemsByFilter(
      client,
      { review_id: reviewId },
      COMMENTS_TABLE,
      "equals"
    );

    // Sort by creation date (oldest first for comments)
    comments.sort(
      (a: Comment, b: Comment) =>
        new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
    );

    // Apply pagination
    const startIndex = parseInt(offset as string);
    const endIndex = startIndex + parseInt(limit as string);
    const paginatedComments = comments.slice(startIndex, endIndex);

    // Enhance comments with user details
    const enhancedComments = await Promise.all(
      paginatedComments.map(async (comment: Comment) => {
        const enhancedComment = { ...comment };

        let user;

        // Get user details
        try {
          const userResult = await client.send(
            new GetCommand({
              TableName: USERS_TABLE,
              Key: { user_id: comment.user_id },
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
          console.error("Error fetching user for comment:", error);
        }

        return { ...enhancedComment, user };
      })
    );

    res.json({
      comments: enhancedComments,
      total: comments.length,
      has_more: endIndex < comments.length,
    });
  } catch (error: any) {
    console.error("Get comments error:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

export const getComment = asyncHandler(async (req: Request, res: Response) => {
  try {
    const { commentId } = req.params;

    const result = await client.send(
      new GetCommand({
        TableName: COMMENTS_TABLE,
        Key: { comment_id: commentId },
      })
    );

    if (!result.Item) {
      return res.status(404).json({ error: "Comment not found" });
    }

    let enhancedComment = { ...result.Item };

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
        enhancedComment.user = user;
      }
    } catch (error) {
      console.error("Error fetching user for comment:", error);
    }

    res.json(enhancedComment);
  } catch (error: any) {
    console.error("Get comment error:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

export const createComment = asyncHandler(
  async (req: Request, res: Response) => {
    try {
      const { reviewId } = req.params;
      const { error, value } = createCommentSchema.validate(req.body);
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

      const userId = decoded.sub;

      // Check if review exists
      const reviewResult = await client.send(
        new GetCommand({
          TableName: REVIEWS_TABLE,
          Key: { review_id: reviewId },
        })
      );

      if (!reviewResult.Item) {
        return res.status(404).json({ error: "Review not found" });
      }

      const { content } = value;

      const comment: Comment = {
        comment_id: uuidv4(),
        review_id: reviewId,
        user_id: userId,
        content,
        like_count: 0,
        created_at: new Date().toISOString(),
      };

      await client.send(
        new PutCommand({
          TableName: COMMENTS_TABLE,
          Item: comment,
        })
      );

      // Update review comment count
      const currentCommentCount = reviewResult.Item.comment_count || 0;
      await client.send(
        new UpdateCommand({
          TableName: REVIEWS_TABLE,
          Key: { review_id: reviewId },
          UpdateExpression:
            "SET comment_count = :count, updated_at = :updated_at",
          ExpressionAttributeValues: {
            ":count": currentCommentCount + 1,
            ":updated_at": new Date().toISOString(),
          },
        })
      );

      res.status(201).json(comment);
    } catch (error: any) {
      console.error("Create comment error:", error);
      if (error.status) {
        res.status(error.status).json({ error: error.message });
      } else {
        res.status(500).json({ error: "Internal server error" });
      }
    }
  }
);

export const updateComment = asyncHandler(
  async (req: Request, res: Response) => {
    try {
      const { commentId } = req.params;
      const { error, value } = updateCommentSchema.validate(req.body);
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

      const userId = decoded.sub;

      // Check if comment exists and user owns it
      const existingComment = await client.send(
        new GetCommand({
          TableName: COMMENTS_TABLE,
          Key: { comment_id: commentId },
        })
      );

      if (!existingComment.Item) {
        return res.status(404).json({ error: "Comment not found" });
      }

      if (existingComment.Item.user_id !== userId) {
        return res
          .status(403)
          .json({ error: "Not authorized to update this comment" });
      }

      const updatedComment = await updateItem(
        client,
        {
          ...value,
          comment_id: commentId,
          updated_at: new Date().toISOString(),
        },
        COMMENTS_TABLE,
        "comment_id"
      );

      res.json(updatedComment);
    } catch (error: any) {
      console.error("Update comment error:", error);
      if (error.status) {
        res.status(error.status).json({ error: error.message });
      } else {
        res.status(500).json({ error: "Internal server error" });
      }
    }
  }
);

export const deleteComment = asyncHandler(
  async (req: Request, res: Response) => {
    try {
      const { commentId } = req.params;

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

      // Check if comment exists and user owns it
      const existingComment = await client.send(
        new GetCommand({
          TableName: COMMENTS_TABLE,
          Key: { comment_id: commentId },
        })
      );

      if (!existingComment.Item) {
        return res.status(404).json({ error: "Comment not found" });
      }

      if (existingComment.Item.user_id !== userId) {
        return res
          .status(403)
          .json({ error: "Not authorized to delete this comment" });
      }

      const reviewId = existingComment.Item.review_id;

      // Delete comment
      await client.send(
        new DeleteItemCommand({
          TableName: COMMENTS_TABLE,
          Key: marshall({ comment_id: commentId }),
        })
      );

      // Update review comment count
      const reviewResult = await client.send(
        new GetCommand({
          TableName: REVIEWS_TABLE,
          Key: { review_id: reviewId },
        })
      );

      if (reviewResult.Item) {
        const currentCommentCount = reviewResult.Item.comment_count || 0;
        const newCount = Math.max(0, currentCommentCount - 1);

        await client.send(
          new UpdateCommand({
            TableName: REVIEWS_TABLE,
            Key: { review_id: reviewId },
            UpdateExpression:
              "SET comment_count = :count, updated_at = :updated_at",
            ExpressionAttributeValues: {
              ":count": newCount,
              ":updated_at": new Date().toISOString(),
            },
          })
        );
      }

      res.json({ message: "Comment deleted successfully" });
    } catch (error: any) {
      console.error("Delete comment error:", error);
      res.status(500).json({ error: "Internal server error" });
    }
  }
);
