FROM python:3.12-slim
WORKDIR /app
COPY requirements.txt .
RUN python -m pip install --no-cache-dir -r requirements.txt
COPY desk /app/desk
COPY qa/manual.csv /app/qa/manual.csv
COPY qa/sql/version_gaps.sql qa/sql/response_mismatches.sql qa/sql/waiting_mismatches.sql /app/qa/sql/
COPY start.py .
RUN useradd --system --uid 10001 deskflow && mkdir /data && chown deskflow /data
USER deskflow
ENV DESK_DB=/data/desk.sqlite3 PYTHONDONTWRITEBYTECODE=1
EXPOSE 8774
CMD ["python", "start.py", "--host", "0.0.0.0"]
