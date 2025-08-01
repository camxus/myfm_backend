import Joi from 'joi';

export const createReviewSchema = Joi.object({
  project_id: Joi.string().required(),
  rating: Joi.number().min(1).max(5).required(),
  content: Joi.string().max(2000).optional(),
});

export const updateReviewSchema = Joi.object({
  rating: Joi.number().min(1).max(5).optional(),
  content: Joi.string().max(2000).optional(),
});