FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PORT=8080

WORKDIR /app

# Install Python dependencies first for better Docker layer caching
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Copy backend source code
COPY . .

# Ensure uploads directory exists inside the container
RUN mkdir -p /app/uploads

EXPOSE 8080

# Use shell form so Cloud Run's $PORT expands cleanly; flags come before APP for Click/Uvicorn 0.58+
CMD ["sh", "-c", "exec uvicorn --host 0.0.0.0 --port ${PORT:-8080} main:app"]
