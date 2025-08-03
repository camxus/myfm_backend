import Joi from 'joi';

export const createDiaryEntrySchema = Joi.object({
  project_id: Joi.string().required(),
  entry_date: Joi.string().isoDate().required(),
  rating: Joi.number().min(1).max(5).optional(),
});

export const updateDiaryEntrySchema = Joi.object({
  entry_date: Joi.string().isoDate().optional(),
  rating: Joi.number().min(1).max(5).optional(),
});