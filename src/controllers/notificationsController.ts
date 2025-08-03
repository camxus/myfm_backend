import { Request, Response } from "express";
import { asyncHandler } from "../middleware/asyncHandler";
import { validationErrorHandler } from "../middleware/errorMiddleware";
import { v4 as uuidv4 } from "uuid";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  GetCommand,
  PutCommand,
  UpdateCommand,
  DeleteCommand,
  ScanCommand,
} from "@aws-sdk/lib-dynamodb";
import { marshall, unmarshall } from "@aws-sdk/util-dynamodb";
import jwt from "jsonwebtoken";
import { scanItems, updateItem } from "../utils/dynamoDB";
import { Notification } from "../types/index";
import { notificationSchema, updateNotificationSchema } from "../utils/validation/notificationsValidation";

const client = new DynamoDBClient({ region: process.env.AWS_REGION_CODE });
const TABLE_NAME = "Notifications";
const SORT_KEY = "notification_id";

export const getNotifications = async (userId: string) => {
  const items = await scanItems<Notification>(
    client,
    { user_id: userId },
    TABLE_NAME,
    "equals"
  );

  // Sort by updated_at descending (or created_at if updated_at null)
  items?.sort((a, b) => {
    const aTime = a.updated_at || a.created_at;
    const bTime = b.updated_at || b.created_at;
    return new Date(bTime).getTime() - new Date(aTime).getTime();
  });
  return items;
};

export const getNotification = async (notificaitonId: string) => {
  const result = await client.send(
    new GetCommand({
      TableName: TABLE_NAME,
      Key: marshall({ notification_id: notificaitonId }),
    })
  );

  if (!result.Item) {
    throw { status: 404, message: "Notification not found" };
  }

  return unmarshall(result.Item);
};

export const createNotification = async (body: Notification) => {
  const { error, value } = notificationSchema.validate(body);
  if (error) throw validationErrorHandler(error);

  const item = {
    ...value,
    notification_id: uuidv4(),
    created_at: new Date().toISOString(),
  };

  await client.send(
    new PutCommand({
      TableName: TABLE_NAME,
      Item: marshall(item),
    })
  );

  return item;
};

export const updateNotification = async (notificationId: string, body: Partial<Notification>) => {
  try {
    const { error, value } = updateNotificationSchema.validate(body);
    if (error) throw validationErrorHandler(error);

    const p = {
      ...value,
      [SORT_KEY]: notificationId,
    };

    const updated = updateItem(client, p, TABLE_NAME, SORT_KEY);

    return updated;
  } catch {
    throw { status: 500, error: "Update failed" };
  }
};

export const deleteNotification = async (req: Request) => {
  const result = await client.send(
    new DeleteCommand({
      TableName: TABLE_NAME,
      Key: marshall({ notification_id: req.params.notification_id }),
      ReturnValues: "ALL_OLD",
    })
  );

  if (!result.Attributes) {
    throw { status: 404, message: "Notification not found" };
  }

  return null;
};

export default {
  /**
   * @swagger
   * /notifications:
   *   post:
   *     summary: Create a new notification
   *     tags: [Notification]
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             $ref: '#/components/schemas/CreateNotificationDto'
   *     responses:
   *       201:
   *         description: Created notification entry
   *         content:
   *           application/json:
   *             schema:
   *               $ref: '#/components/schemas/Notification'
   */
  createNotification: asyncHandler(async (req: Request, res: Response) => {
    try {
      const item = await createNotification(req.body);
      res.status(201).json(item);
    } catch (e: any) {
      res.status(e.status || 500).json({ error: e.message });
    }
  }),

  /**
   * @swagger
   * /notifications/{notification_id}:
   *   put:
   *     summary: Update a notification by ID via query parameters
   *     tags: [Notification]
   *     parameters:
   *       - in: path
   *         name: notification_id
   *         required: true
   *         schema:
   *           type: string
   *       - in: query
   *         name: is_read
   *         schema:
   *           type: boolean
   *         description: Whether the notification has been read
   *     responses:
   *       200:
   *         description: Updated notification entry
   *         content:
   *           application/json:
   *             schema:
   *               $ref: '#/components/schemas/Notification'
   *       404:
   *         description: Notification not found
   */
  updateNotification: asyncHandler(async (req: Request, res: Response) => {
    try {
      const updated = await updateNotification(
        req.params.notificationId,
        req.body
      );
      res.status(200).json(updated);
    } catch (e: any) {
      res.status(e.status || 500).json({ error: e.message });
    }
  }),

  /**
   * @swagger
   * /notifications:
   *   get:
   *     summary: Get all notifications
   *     tags: [Notification]
   *     responses:
   *       200:
   *         description: A list of all notifications
   *         content:
   *           application/json:
   *             schema:
   *               type: array
   *               items:
   *                 $ref: '#/components/schemas/Notification'
   */
  getNotifications: asyncHandler(async (req: Request, res: Response) => {
    try {
      // Get ID Token from custom header (or wherever your client sends it)
      const idToken = req.headers["x-id-token"] as string | undefined;
      if (!idToken) {
        throw { status: 401, message: "ID Token header missing" };
      }

      // Decode ID token
      const decoded = jwt.decode(idToken) as {
        sub?: string;
        "custom:user_type"?: string;
      } | null;
      if (!decoded?.sub || !decoded["custom:user_type"]) {
        throw { status: 401, message: "Invalid ID Token payload" };
      }

      const userId = decoded.sub;
      const user_type = decoded["custom:user_type"];

      const notifications = await getNotifications(userId);
      res.status(200).json(notifications);
    } catch (e: any) {
      res.status(e.status).json({ error: e.message });
    }
  }),

  /**
   * @swagger
   * /notifications/{notification_id}:
   *   get:
   *     summary: Get a notification by ID
   *     tags: [Notification]
   *     parameters:
   *       - in: path
   *         name: notification_id
   *         required: true
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: Notification found
   *         content:
   *           application/json:
   *             schema:
   *               $ref: '#/components/schemas/Notification'
   *       404:
   *         description: Notification not found
   */
  getNotification: asyncHandler(async (req: Request, res: Response) => {
    try {
      const notification = await getNotification(req.params.notificaitonId);
      res.status(200).json(notification);
    } catch (e: any) {
      res.status(e.status || 500).json({ error: e.message });
    }
  }),

  /**
   * @swagger
   * /notifications/{notification_id}:
   *   delete:
   *     summary: Delete a notification
   *     tags: [Notification]
   *     parameters:
   *       - in: path
   *         name: notification_id
   *         required: true
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: Successfully deleted notification
   *       404:
   *         description: Notification not found
   */
  deleteNotification: asyncHandler(async (req: Request, res: Response) => {
    try {
      const deleted = await deleteNotification(req);
      res.status(200).json(deleted);
    } catch (e: any) {
      res.status(e.status).json({ error: e.message });
    }
  }),
};

/**
 * @swagger
 * components:
 *   schemas:
 *     Notification:
 *       type: object
 *       properties:
 *         notification_id:
 *           type: string
 *           format: uuid
 *           example: "123e4567-e89b-12d3-a456-426614174000"
 *         user_id:
 *           type: string
 *           format: uuid
 *           example: "987e6543-e21b-12d3-a456-426655440000"
 *         user_type:
 *           type: string
 *           enum:
 *             - customer
 *             - therapist
 *           example: "customer"
 *         notification_type:
 *           type: string
 *           example: "match_request"
 *         title:
 *           type: string
 *           example: "New Match Request"
 *         action_url:
 *           type: string
 *           format: uri
 *           example: "https://example.com/match/123"
 *           nullable: true
 *         expo_action_uri:
 *           type: string
 *           example: "exp://action-uri"
 *           nullable: true
 *         message:
 *           type: string
 *           example: "You have a new match request from John Doe."
 *         is_read:
 *           type: boolean
 *           example: false
 *         created_at:
 *           type: string
 *           format: date-time
 *           example: "2025-07-08T12:34:56Z"
 *         updated_at:
 *           type: string
 *           format: date-time
 *           example: "2025-07-08T13:00:00Z"
 *           nullable: true
 *
 *     CreateNotificationDto:
 *       type: object
 *       required:
 *         - user_id
 *         - user_type
 *         - notification_type
 *         - title
 *         - message
 *       properties:
 *         user_id:
 *           type: string
 *           format: uuid
 *           example: "987e6543-e21b-12d3-a456-426655440000"
 *         user_type:
 *           type: string
 *           enum:
 *             - customer
 *             - therapist
 *           example: "customer"
 *         notification_type:
 *           type: string
 *           example: "match_request"
 *         title:
 *           type: string
 *           example: "New Match Request"
 *         action_url:
 *           type: string
 *           format: uri
 *           example: "https://example.com/match/123"
 *           nullable: true
 *         expo_action_uri:
 *           type: string
 *           example: "exp://action-uri"
 *           nullable: true
 *         message:
 *           type: string
 *           example: "You have a new match request from John Doe."
 *         is_read:
 *           type: boolean
 *           example: false
 *
 *     UpdateNotificationDto:
 *       allOf:
 *         - $ref: '#/components/schemas/CreateNotificationDto'
 */
