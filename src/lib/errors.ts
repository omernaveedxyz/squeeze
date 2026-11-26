export class StaleJobError extends Error {
  constructor() {
    super('This job was replaced by a newer request.');
    this.name = 'StaleJobError';
  }
}
