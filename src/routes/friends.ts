import { Router } from "express";
import {
  getFriendsActivity,
  getFriendsCurrentlyPlaying,
  getFriendsDiaryEntries,
} from "../controllers/friendsController";
import { isAuth } from "../middleware/auth";

const router = Router();

// Review likes
router.get("/friends/diary", isAuth, getFriendsDiaryEntries);
router.get("/friends/activity", isAuth, getFriendsActivity);
router.get("/friends/currently-playing", isAuth, getFriendsCurrentlyPlaying);

export default router;
