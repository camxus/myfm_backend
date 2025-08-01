import { Request, Response } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { DynamoDBClient, DeleteItemCommand } from '@aws-sdk/client-dynamodb';
import { GetCommand, PutCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { marshall } from '@aws-sdk/util-dynamodb';
import { Like } from '../types';
import { asyncHandler } from '../middleware/asyncHandler';
import { itemsByFilter } from '../utils/dynamoDB';
import jwt from 'jsonwebtoken';

const client = new DynamoDBClient({ region: process.env.AWS_REGION_CODE });
const LIKES_TABLE = "Likes";
const REVIEWS_TABLE = "Reviews";
const COMMENTS_TABLE = "Comments";

// Like a review
export const likeReview = asyncHandler(async (req: Request, res: Response) => {
  try {
    const { reviewId } = req.params;
    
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
      return res.status(404).json({ error: 'Review not found' });
    }

    // Check if user already liked this review
    const existingLikes = await itemsByFilter(
      client,
      { user_id: userId, target_id: reviewId, target_type: 'review' },
      LIKES_TABLE,
      "equals"
    );

    if (existingLikes && existingLikes.length > 0) {
      return res.status(400).json({ error: 'You have already liked this review' });
    }

    // Create like
    const like: Like = {
      like_id: uuidv4(),
      user_id: userId,
      target_id: reviewId,
      target_type: 'review',
      created_at: new Date().toISOString(),
    };

    await client.send(
      new PutCommand({
        TableName: LIKES_TABLE,
        Item: like,
      })
    );

    // Update review like count
    const currentLikeCount = reviewResult.Item.like_count || 0;
    await client.send(
      new UpdateCommand({
        TableName: REVIEWS_TABLE,
        Key: { review_id: reviewId },
        UpdateExpression: 'SET like_count = :count, updated_at = :updated_at',
        ExpressionAttributeValues: {
          ':count': currentLikeCount + 1,
          ':updated_at': new Date().toISOString(),
        },
      })
    );

    res.status(201).json({ 
      message: 'Review liked successfully',
      like_count: currentLikeCount + 1
    });
  } catch (error: any) {
    console.error("Like review error:", error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Unlike a review
export const unlikeReview = asyncHandler(async (req: Request, res: Response) => {
  try {
    const { reviewId } = req.params;
    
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
      return res.status(404).json({ error: 'Review not found' });
    }

    // Find existing like
    const existingLikes = await itemsByFilter(
      client,
      { user_id: userId, target_id: reviewId, target_type: 'review' },
      LIKES_TABLE,
      "equals"
    );

    if (!existingLikes || existingLikes.length === 0) {
      return res.status(404).json({ error: 'Like not found' });
    }

    const likeToDelete = existingLikes[0];

    // Delete like
    await client.send(
      new DeleteItemCommand({
        TableName: LIKES_TABLE,
        Key: marshall({ like_id: likeToDelete.like_id }),
      })
    );

    // Update review like count
    const currentLikeCount = reviewResult.Item.like_count || 0;
    const newCount = Math.max(0, currentLikeCount - 1);
    
    await client.send(
      new UpdateCommand({
        TableName: REVIEWS_TABLE,
        Key: { review_id: reviewId },
        UpdateExpression: 'SET like_count = :count, updated_at = :updated_at',
        ExpressionAttributeValues: {
          ':count': newCount,
          ':updated_at': new Date().toISOString(),
        },
      })
    );

    res.json({ 
      message: 'Review unliked successfully',
      like_count: newCount
    });
  } catch (error: any) {
    console.error("Unlike review error:", error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Like a comment
export const likeComment = asyncHandler(async (req: Request, res: Response) => {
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

    // Check if comment exists
    const commentResult = await client.send(
      new GetCommand({
        TableName: COMMENTS_TABLE,
        Key: { comment_id: commentId },
      })
    );

    if (!commentResult.Item) {
      return res.status(404).json({ error: 'Comment not found' });
    }

    // Check if user already liked this comment
    const existingLikes = await itemsByFilter(
      client,
      { user_id: userId, target_id: commentId, target_type: 'comment' },
      LIKES_TABLE,
      "equals"
    );

    if (existingLikes && existingLikes.length > 0) {
      return res.status(400).json({ error: 'You have already liked this comment' });
    }

    // Create like
    const like: Like = {
      like_id: uuidv4(),
      user_id: userId,
      target_id: commentId,
      target_type: 'comment',
      created_at: new Date().toISOString(),
    };

    await client.send(
      new PutCommand({
        TableName: LIKES_TABLE,
        Item: like,
      })
    );

    // Update comment like count
    const currentLikeCount = commentResult.Item.like_count || 0;
    await client.send(
      new UpdateCommand({
        TableName: COMMENTS_TABLE,
        Key: { comment_id: commentId },
        UpdateExpression: 'SET like_count = :count, updated_at = :updated_at',
        ExpressionAttributeValues: {
          ':count': currentLikeCount + 1,
          ':updated_at': new Date().toISOString(),
        },
      })
    );

    res.status(201).json({ 
      message: 'Comment liked successfully',
      like_count: currentLikeCount + 1
    });
  } catch (error: any) {
    console.error("Like comment error:", error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Unlike a comment
export const unlikeComment = asyncHandler(async (req: Request, res: Response) => {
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

    // Check if comment exists
    const commentResult = await client.send(
      new GetCommand({
        TableName: COMMENTS_TABLE,
        Key: { comment_id: commentId },
      })
    );

    if (!commentResult.Item) {
      return res.status(404).json({ error: 'Comment not found' });
    }

    // Find existing like
    const existingLikes = await itemsByFilter(
      client,
      { user_id: userId, target_id: commentId, target_type: 'comment' },
      LIKES_TABLE,
      "equals"
    );

    if (!existingLikes || existingLikes.length === 0) {
      return res.status(404).json({ error: 'Like not found' });
    }

    const likeToDelete = existingLikes[0];

    // Delete like
    await client.send(
      new DeleteItemCommand({
        TableName: LIKES_TABLE,
        Key: marshall({ like_id: likeToDelete.like_id }),
      })
    );

    // Update comment like count
    const currentLikeCount = commentResult.Item.like_count || 0;
    const newCount = Math.max(0, currentLikeCount - 1);
    
    await client.send(
      new UpdateCommand({
        TableName: COMMENTS_TABLE,
        Key: { comment_id: commentId },
        UpdateExpression: 'SET like_count = :count, updated_at = :updated_at',
        ExpressionAttributeValues: {
          ':count': newCount,
          ':updated_at': new Date().toISOString(),
        },
      })
    );

    res.json({ 
      message: 'Comment unliked successfully',
      like_count: newCount
    });
  } catch (error: any) {
    console.error("Unlike comment error:", error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Get like status for review
export const getReviewLikeStatus = asyncHandler(async (req: Request, res: Response) => {
  try {
    const { reviewId } = req.params;
    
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

    const existingLikes = await itemsByFilter(
      client,
      { user_id: userId, target_id: reviewId, target_type: 'review' },
      LIKES_TABLE,
      "equals"
    );

    const isLiked = existingLikes && existingLikes.length > 0;

    res.json({ isLiked });
  } catch (error: any) {
    console.error("Get review like status error:", error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Get like status for comment
export const getCommentLikeStatus = asyncHandler(async (req: Request, res: Response) => {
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

    const existingLikes = await itemsByFilter(
      client,
      { user_id: userId, target_id: commentId, target_type: 'comment' },
      LIKES_TABLE,
      "equals"
    );

    const isLiked = existingLikes && existingLikes.length > 0;

    res.json({ isLiked });
  } catch (error: any) {
    console.error("Get comment like status error:", error);
    res.status(500).json({ error: 'Internal server error' });
  }
});