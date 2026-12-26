CREATE TRIGGER marks_prune AFTER INSERT ON marks BEGIN
  DELETE FROM marks WHERE id < 0;
  UPDATE marks SET id = id WHERE id = 0;
END;
