export interface ServiceHealth {
  status: "ok";
  service: string;
  timestamp: string;
}

export interface ApiError {
  error: {
    code: string;
    message: string;
    requestId: string;
  };
}
