import { Request, Response } from "express";
import axios from "axios";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { GetCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { asyncHandler } from "../middleware/asyncHandler";
import jwt from "jsonwebtoken";

const client = new DynamoDBClient({ region: process.env.AWS_REGION_CODE });
const USERS_TABLE = "Users";

export const spotifyCallback = asyncHandler(
  async (req: Request, res: Response) => {
    try {
      const code = req.query.code as string;
      const state = req.query.state as string; // This should contain the user's JWT token

      if (!code) {
        return res
          .status(400)
          .json({ error: "No authorization code provided" });
      }

      if (!state) {
        return res.status(400).json({ error: "No state parameter provided" });
      }

      // Decode the user ID from the state parameter (JWT token)
      let userId: string;
      try {
        const decoded = jwt.decode(state) as { sub?: string } | null;
        if (!decoded?.sub) {
          return res.status(400).json({ error: "Invalid state parameter" });
        }
        userId = decoded.sub;
      } catch (error) {
        return res.status(400).json({ error: "Invalid state parameter" });
      }

      // Check if user exists
      const userResult = await client.send(
        new GetCommand({
          TableName: USERS_TABLE,
          Key: { user_id: userId },
        })
      );

      if (!userResult.Item) {
        return res.status(404).json({ error: "User not found" });
      }

      // Exchange authorization code for access token
      const basicAuth = Buffer.from(
        `${process.env.SPOTIFY_CLIENT_ID}:${process.env.SPOTIFY_CLIENT_SECRET}`
      ).toString("base64");

      const tokenRes = await axios.post(
        "https://accounts.spotify.com/api/token",
        new URLSearchParams({
          grant_type: "authorization_code",
          code,
          redirect_uri: process.env.SPOTIFY_REDIRECT_URI!,
        }),
        {
          headers: {
            Authorization: `Basic ${basicAuth}`,
            "Content-Type": "application/x-www-form-urlencoded",
          },
        }
      );

      const { access_token, refresh_token, expires_in } = tokenRes.data;

      // Calculate expiration timestamp
      const expiresAt = new Date(Date.now() + expires_in * 1000).toISOString();

      // Update user with Spotify tokens
      await client.send(
        new UpdateCommand({
          TableName: USERS_TABLE,
          Key: { user_id: userId },
          UpdateExpression: "SET spotify = :spotify, updated_at = :updated_at",
          ExpressionAttributeValues: {
            ":spotify": {
              access_token,
              refresh_token,
              expires_at: expiresAt,
              connected_at: new Date().toISOString(),
            },
            ":updated_at": new Date().toISOString(),
          },
        })
      );

      // Get user's Spotify profile to store additional info
      let error;
      try {
        const profileRes = await axios.get("https://api.spotify.com/v1/me", {
          headers: {
            Authorization: `Bearer ${access_token}`,
          },
        });

        const spotifyProfile = profileRes.data;

        // Update user with Spotify profile info
        await client.send(
          new UpdateCommand({
            TableName: USERS_TABLE,
            Key: { user_id: userId },
            UpdateExpression: "SET spotify.profile = :profile",
            ExpressionAttributeValues: {
              ":profile": {
                id: spotifyProfile.id,
                display_name: spotifyProfile.display_name,
                email: spotifyProfile.email,
                country: spotifyProfile.country,
                followers: spotifyProfile.followers?.total || 0,
                images: spotifyProfile.images || [],
              },
            },
          })
        );
      } catch (profileError: any) {
        error = profileError;
        console.error("Error fetching Spotify profile:", profileError);
        // Continue even if profile fetch fails
      }

      // Redirect to frontend success page
      const frontendUrl = process.env.FRONTEND_URL || "http://localhost:3000";
      res.redirect(
        `${frontendUrl}/{userId}?spotify=connected&message=${encodeURIComponent(
          error.message || "Spotify Connected Successfully"
        )}`
      );
    } catch (error: any) {
      console.error("Spotify callback error:", error);

      // Redirect to frontend error page
      const frontendUrl = process.env.FRONTEND_URL || "http://localhost:3000";
      res.redirect(
        `${frontendUrl}/{userId}?spotify=error&message=${encodeURIComponent(
          error.message || "Connection failed"
        )}`
      );
    }
  }
);

export const getSpotifyAuthUrl = asyncHandler(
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

      const scopes = [
        "user-read-private",
        "user-read-email",
        "user-library-read",
        "user-top-read",
        "user-read-recently-played",
        "playlist-read-private",
        "playlist-read-collaborative",
      ].join(" ");

      const authUrl =
        `https://accounts.spotify.com/authorize?` +
        `response_type=code&` +
        `client_id=${process.env.SPOTIFY_CLIENT_ID}&` +
        `scope=${encodeURIComponent(scopes)}&` +
        `redirect_uri=${encodeURIComponent(
          process.env.SPOTIFY_REDIRECT_URI!
        )}&` +
        `state=${token}`; // Pass the JWT token as state

      res.json({ auth_url: authUrl });
    } catch (error: any) {
      console.error("Get Spotify auth URL error:", error);
      res.status(500).json({ error: "Internal server error" });
    }
  }
);

export const disconnectSpotify = asyncHandler(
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

      // Remove Spotify data from user
      await client.send(
        new UpdateCommand({
          TableName: USERS_TABLE,
          Key: { user_id: userId },
          UpdateExpression: "REMOVE spotify SET updated_at = :updated_at",
          ExpressionAttributeValues: {
            ":updated_at": new Date().toISOString(),
          },
        })
      );

      res.json({ message: "Spotify account disconnected successfully" });
    } catch (error: any) {
      console.error("Disconnect Spotify error:", error);
      res.status(500).json({ error: "Internal server error" });
    }
  }
);

export const getSpotifyStatus = asyncHandler(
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

      // Get user's Spotify connection status
      const userResult = await client.send(
        new GetCommand({
          TableName: USERS_TABLE,
          Key: { user_id: userId },
        })
      );

      if (!userResult.Item) {
        return res.status(404).json({ error: "User not found" });
      }

      const spotify = userResult.Item.spotify;
      const isConnected = !!spotify?.access_token;

      res.json({
        is_connected: isConnected,
        profile: spotify?.profile || null,
        connected_at: spotify?.connected_at || null,
      });
    } catch (error: any) {
      console.error("Get Spotify status error:", error);
      res.status(500).json({ error: "Internal server error" });
    }
  }
);

export const getCurrentlyPlaying = asyncHandler(
  async (req: Request, res: Response) => {
    const authHeader = req.headers.authorization;
    const userId = req.params.userId;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res
        .status(401)
        .json({ message: "Authorization header missing or malformed" });
    }

    // const token = authHeader.split(" ")[1];
    // const decoded = jwt.decode(token) as { sub?: string } | null;

    // if (!decoded?.sub) {
    //   return res.status(401).json({ message: "Invalid token payload" });
    // }

    // const userId = decoded.sub;

    // Get Spotify tokens from DB
    const userResult = await client.send(
      new GetCommand({
        TableName: USERS_TABLE,
        Key: { user_id: userId },
      })
    );

    const spotify = userResult.Item?.spotify;
    if (!spotify?.access_token) {
      return res
        .status(400)
        .json({ error: "User is not connected to Spotify" });
    }

    try {
      const playbackRes = await axios.get(
        "https://api.spotify.com/v1/me/player/currently-playing",
        {
          headers: {
            Authorization: `Bearer ${spotify.access_token}`,
          },
        }
      );

      if (!playbackRes.data || !playbackRes.data.item) {
        return res.status(200).json({ is_playing: false });
      }

      const track = playbackRes.data.item;
      const is_playing = playbackRes.data.is_playing;
      const progress_ms = playbackRes.data.progress_ms;
      const duration_ms = track.duration_ms;

      res.json({
        is_playing,
        track_name: track.name,
        artist_name: track.artists.map((a: any) => a.name).join(", "),
        album_name: track.album.name,
        album_art_url: track.album.images?.[0]?.url || null,
        spotify_rul: track.external_urls?.spotify || null,
        progress_ms,
        duration_ms,
      });
    } catch (error: any) {
      res
        .status(500)
        .json({ error: "Failed to fetch currently playing track" });
    }
  }
);

export const searchSpotify = asyncHandler(
  async (req: Request, res: Response) => {
    const authHeader = req.headers.authorization;
    const { q, type = "artist,track" } = req.query;

    if (!q || typeof q !== "string") {
      return res.status(400).json({ error: "Missing search query (?q=...)" });
    }
    const basicAuth = Buffer.from(
      `${process.env.SPOTIFY_CLIENT_ID}:${process.env.SPOTIFY_CLIENT_SECRET}`
    ).toString("base64");

    try {
      const response = await axios.get("https://api.spotify.com/v1/search", {
        headers: {
          Authorization: `Bearer ${basicAuth}`,
        },
        params: {
          q,
          type,
          limit: 10,
        },
      });

      return res.json({ results: response.data });
    } catch (error: any) {
      res.status(500).json({ error: "Failed to search Spotify" });
    }
  }
);

export const getAlbum = asyncHandler(async (req: Request, res: Response) => {
  const { id } = req.query;

  if (!id || typeof id !== "string") {
    return res.status(400).json({ error: "Missing album id (?id=...)" });
  }

  try {
    // Get access token using Client Credentials Flow
    const tokenResponse = await axios.post(
      "https://accounts.spotify.com/api/token",
      new URLSearchParams({ grant_type: "client_credentials" }),
      {
        headers: {
          Authorization:
            "Basic " +
            Buffer.from(
              `${process.env.SPOTIFY_CLIENT_ID}:${process.env.SPOTIFY_CLIENT_SECRET}`
            ).toString("base64"),
          "Content-Type": "application/x-www-form-urlencoded",
        },
      }
    );

    const accessToken = tokenResponse.data.access_token;

    const albumResponse = await axios.get(
      `https://api.spotify.com/v1/albums/${id}`,
      {
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
        params: {},
      }
    );

    res.json(albumResponse.data);
  } catch (error: any) {
    console.error("Get album error:", error);
    res.status(500).json({ error: "Failed to retrieve album from Spotify" });
  }
});
