const grpc = require("@grpc/grpc-js");
const spec = grpc.loadPackageDefinition(
  require("@grpc/proto-loader").loadSync("stock.proto", { defaults: true }),
);
const client = new spec.Stock(
  process.env.STOCK || "127.0.0.1:50051",
  grpc.credentials.createInsecure(),
);
module.exports = (method, data, trace) =>
  new Promise((resolve, reject) => {
    const metadata = new grpc.Metadata();
    metadata.set("x-correlation-id", trace || crypto.randomUUID());
    client[method](
      data,
      metadata,
      { deadline: Date.now() + 1800 },
      (err, result) => {
        if (!err) return resolve(result);
        reject(
          err.code === 9
            ? { status: 409, message: "Insufficient stock" }
            : { status: 503, message: "Warehouse unavailable" },
        );
      },
    );
  });
