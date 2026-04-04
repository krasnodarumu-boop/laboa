# Используем официальный образ Node.js
FROM node:18-alpine

# Устанавливаем рабочую директорию
WORKDIR /app

# Копируем package.json и package-lock.json (оба файла нужны для npm ci)
COPY package*.json ./

# Устанавливаем зависимости (используем npm install вместо npm ci для простоты)
RUN npm install --production

# Копируем исходный код
COPY . .

# Создаём папку public если её нет
RUN mkdir -p public

# Открываем порт
EXPOSE 10000

# Запускаем приложение
CMD ["node", "server.js"]