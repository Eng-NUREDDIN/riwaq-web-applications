FROM python:3.13-slim AS warehouse
WORKDIR /app
RUN pip install --no-cache-dir grpcio==1.86.0 protobuf==7.37.0
COPY warehouse.py stock_pb2*.py ./
CMD ["python","warehouse.py"]
FROM node:22-slim AS api
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY *.js stock.proto schema.sql ./
COPY public public
USER node
CMD ["node","index.js"]
