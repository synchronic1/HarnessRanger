"""Minimal DSPy test double for exercising the optimizer bridge without network calls."""


def configure(**kwargs):
    del kwargs


class LM:
    def __init__(self, model):
        self.model = model


class Signature:
    def __init__(self, schema, instructions):
        self.schema = schema
        self.instructions = instructions


class Predict:
    def __init__(self, signature):
        self.signature = signature


class Example:
    def __init__(self, **kwargs):
        self.__dict__.update(kwargs)

    def with_inputs(self, *names):
        self.inputs = names
        return self


class Prediction:
    def __init__(self, **kwargs):
        self.__dict__.update(kwargs)


class _Details:
    candidates = ["baseline", "candidate"]


class GEPA:
    def __init__(self, metric, auto, track_stats):
        self.metric = metric
        self.auto = auto
        self.track_stats = track_stats

    def compile(self, student, trainset, valset):
        assert trainset and valset
        student.signature.instructions += "\nUse the verified expected behavior."
        student.detailed_results = _Details()
        return student
