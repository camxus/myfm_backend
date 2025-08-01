import { Router } from 'express';
import { 
  getComments,
  getComment,
  createComment,
  updateComment,
  deleteComment
} from '../controllers/commentsController';

const router = Router();

// Get comments for a review
router.get('/review/:reviewId', getComments);

// Get specific comment
router.get('/:commentId', getComment);

// Create comment on a review
router.post('/review/:reviewId', createComment);

// Update comment
router.put('/:commentId', updateComment);

// Delete comment
router.delete('/:commentId', deleteComment);

export default router;