import { Router } from "express";
import {
  getProfile,
  updateProfile,
  deleteProfile,
  getAllProfiles,
  getUserStats,
  searchProfiles,
} from "../controllers/profileController";
import { isAuth } from "../middleware/auth";

const router = Router();

// Get all profiles (public)
router.get("/search", isAuth, searchProfiles);

// Get all profiles (public)
router.patch("/", isAuth, updateProfile);

// Get user stats
router.get("/:userId/stats", getUserStats);

// Get specific user's profile
router.get("/:username", getProfile);

export default router;
