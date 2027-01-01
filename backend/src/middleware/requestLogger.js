export function requestLogger(request, response, next) {
  const start = process.hrtime.bigint();
  const path = request.path;
  response.on('finish', () => {
    const elapsed = Number(process.hrtime.bigint() - start) / 1e6;
    console.log(`${request.method} ${path} ${response.statusCode} ${elapsed.toFixed(1)}ms`);
  });
  next();
}
