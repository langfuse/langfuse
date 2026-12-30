let stopping = false;

/** Called once a signal starts the worker's drain; a crash drain never calls it, so a refit that crashes its worker is not repeated. */
export const stopTopicRefitsForShutdown = (): void => {
  stopping = true;
};

export const topicRefitsStopping = (): boolean => stopping;
