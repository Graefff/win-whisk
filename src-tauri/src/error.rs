use serde::Serialize;
use thiserror::Error;

#[derive(Debug, Error)]
pub enum AppError {
    #[error("{0}")]
    InvalidPath(String),

    #[error("{0}")]
    InvalidInput(String),

    #[error("{0}")]
    NotFound(String),

    #[error("A local database error occurred")]
    Database(#[from] rusqlite::Error),

    #[error("A filesystem error occurred")]
    Io(#[from] std::io::Error),

    #[error("{0}")]
    OperationFailed(String),
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SerializedError<'a> {
    code: &'static str,
    message: &'a str,
}

impl AppError {
    pub fn code(&self) -> &'static str {
        match self {
            Self::InvalidPath(_) => "INVALID_PATH",
            Self::InvalidInput(_) => "INVALID_INPUT",
            Self::NotFound(_) => "NOT_FOUND",
            Self::Database(_) => "DATABASE_ERROR",
            Self::Io(_) => "IO_ERROR",
            Self::OperationFailed(_) => "OPERATION_FAILED",
        }
    }
}

impl Serialize for AppError {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: serde::Serializer,
    {
        let msg = self.to_string();
        SerializedError {
            code: self.code(),
            message: &msg,
        }
        .serialize(serializer)
    }
}

pub type AppResult<T> = Result<T, AppError>;
