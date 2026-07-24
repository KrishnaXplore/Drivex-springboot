FROM node:18-alpine

RUN apk add --no-cache wget

WORKDIR /usr/src/app

COPY package*.json ./
RUN npm install --only=production

COPY . .

USER node

EXPOSE 8081
CMD ["node", "server.js"]
