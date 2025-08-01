import { ValidationError } from 'joi';

export const validationErrorHandler = (error: ValidationError) => {
  return {
    status: 400,
    message: error.details.map(detail => detail.message).join(', ')
  };
};