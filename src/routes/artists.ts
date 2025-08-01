import { Router } from "express";
import {
  getArtists,
  getArtist,
  createArtist,
  updateArtist,
  deleteArtist,
  searchArtists,
} from "../controllers/artistsController";
import { isAuth } from "../middleware/auth";

const router = Router();

// Get all artists (public)
router.get("/", getArtists);

// Search Artists
router.get("/search", searchArtists);

// Get a specific artist by ID (public)
router.get("/:artistId", getArtist);

// Create a new artist (protected)
router.post("/", isAuth, createArtist);

// Update an existing artist by ID (protected)
router.patch("/:artistId", isAuth, updateArtist);

// Delete an artist by ID (protected)
router.delete("/:artistId", isAuth, deleteArtist);

export default router;
