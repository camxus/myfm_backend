import { Request, Response } from "express";
import { v4 as uuidv4 } from "uuid";
import {
  DynamoDBClient,
  DeleteItemCommand,
  ScanCommand,
  ScanCommandInput,
} from "@aws-sdk/client-dynamodb";
import {
  GetCommand,
  PutCommand,
  UpdateCommand,
  DeleteCommand,
} from "@aws-sdk/lib-dynamodb";
import { asyncHandler } from "../middleware/asyncHandler";
import { Artist } from "../types";
import {
  createItem,
  getAllItems,
  itemsByFilter,
  updateItem,
} from "../utils/dynamoDB";
import { saveItemImage } from "../utils/s3";
import { S3Client } from "@aws-sdk/client-s3";

const client = new DynamoDBClient({ region: process.env.AWS_REGION_CODE });
const s3client = new S3Client({ region: process.env.AWS_REGION_CODE });
const ARTISTS_TABLE = "Artists";

export const getArtists = asyncHandler(async (req: Request, res: Response) => {
  try {
    const artists = await getAllItems(client, ARTISTS_TABLE);
    res.json(artists);
  } catch (error: any) {
    console.error("Get artists error:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

export const getArtist = asyncHandler(async (req: Request, res: Response) => {
  try {
    const { artistId } = req.params;

    const result = await client.send(
      new GetCommand({
        TableName: ARTISTS_TABLE,
        Key: { artist_id: artistId },
      })
    );

    if (!result.Item) {
      return res.status(404).json({ error: "Artist not found" });
    }

    res.json(result.Item);
  } catch (error: any) {
    console.error("Get artist error:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

export const createArtist = asyncHandler(
  async (req: Request, res: Response) => {
    try {
      const { name, genres, image, rating, description } = req.body;

      const artistId = uuidv4();
      const artist: Artist = {
        artist_id: artistId,
        name,
        genres,
        image: await saveItemImage(
          s3client,
          image,
          `artists/${artistId}/image.jpg`
        ),
        rating,
        description,
        created_at: new Date().toISOString(),
      };

      await createItem(client, artist, ARTISTS_TABLE, "artist_id");
      res.status(201).json(artist);
    } catch (error: any) {
      console.error("Create artist error:", error);
      res.status(500).json({ error: "Internal server error" });
    }
  }
);

export const updateArtist = asyncHandler(
  async (req: Request, res: Response) => {
    try {
      const { artistId } = req.params;
      const updates = { ...req.body, artist_id: artistId };

      if (req.body.image) {
        updates.body.image = await saveItemImage(
          s3client,
          req.body.image,
          `artists/${artistId}/image.jpg`
        );
      }

      const updated = await updateItem(
        client,
        updates,
        ARTISTS_TABLE,
        "artist_id"
      );
      res.json(updated);
    } catch (error: any) {
      console.error("Update artist error:", error);
      res.status(500).json({ error: "Internal server error" });
    }
  }
);

export const deleteArtist = asyncHandler(
  async (req: Request, res: Response) => {
    try {
      const { artistId } = req.params;

      await client.send(
        new DeleteCommand({
          TableName: ARTISTS_TABLE,
          Key: { artist_id: artistId },
        })
      );

      res.status(204).end();
    } catch (error: any) {
      console.error("Delete artist error:", error);
      res.status(500).json({ error: "Internal server error" });
    }
  }
);

export const searchArtists = asyncHandler(
  async (req: Request, res: Response) => {
    try {
      const { q } = req.query;
      if (!q || typeof q !== "string") {
        return res
          .status(400)
          .json({ error: "Query parameter 'q' is required" });
      }

      // DynamoDB scan with filter expression for 'contains' on name attribute
      const params: ScanCommandInput = {
        TableName: ARTISTS_TABLE,
        FilterExpression: "contains(#name, :searchTerm)",
        ExpressionAttributeNames: {
          "#name": "name",
        },
        ExpressionAttributeValues: {
          ":searchTerm": { S: q },
        },
      };

      const result = await client.send(new ScanCommand(params));

      res.json(result.Items || []);
    } catch (error: any) {
      console.error("Search artists error:", error);
      res.status(500).json({ error: "Internal server error" });
    }
  }
);
