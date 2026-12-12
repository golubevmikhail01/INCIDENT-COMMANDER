FROM python:3.14-slim

WORKDIR /app

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY app ./app

# The SQLite file lives inside the container, in a folder the app user can write to.
RUN useradd --create-home appuser && mkdir /app/data && chown appuser /app/data
ENV DB_PATH=/app/data/payments.sqlite \
    PYTHONUNBUFFERED=1

EXPOSE 8000
USER appuser
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
