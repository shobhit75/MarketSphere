import type { RequestHandler } from 'express';

export const requireCustomer: RequestHandler = (req, res, next) => {
  // This header adapter is local-development only. Production must use the
  // real JWT/session authentication middleware before customer routes are enabled.
  const demoEnabled =
    process.env.NODE_ENV !== 'production' && process.env.DEMO_AUTH_ENABLED === 'true';

  if (!demoEnabled) {
    res.status(401).json({
      error: {
        code: 'UNAUTHENTICATED',
        message: 'Customer authentication is required.',
        requestId: res.locals.requestId,
      },
    });
    return;
  }

  const customerId = req.header('x-demo-customer-id');
  if (!customerId || !/^[1-9]\d{0,18}$/.test(customerId)) {
    res.status(401).json({
      error: {
        code: 'UNAUTHENTICATED',
        message: 'Supply a valid X-Demo-Customer-ID for local development.',
        requestId: res.locals.requestId,
      },
    });
    return;
  }

  res.locals.customerId = customerId;
  next();
};
