"""Dry run of patches/7070/aurix-llm/train_aurix.py with the ML libraries stubbed out.

The script used to stop with NameError: GRAD_ACC is not defined (the setting is GRAD_ACCUM) right before training,
after the model had already loaded. It also passed tokenizer= and max_seq_length= straight to SFTTrainer, which
newer trl rejects. These tests run main() end to end against fake trl releases whose SFTTrainer and SFTConfig take
the same arguments as the real ones (signatures read from the published 0.11.4, 0.15.2, 0.19.1 and 1.19.0 wheels),
so either mistake fails here instead of on the GPU box.
"""
import ast
import importlib.util
import json
import sys
import types
from pathlib import Path
from unittest.mock import MagicMock

import pytest

SCRIPT = Path(__file__).resolve().parent.parent / "patches" / "7070" / "aurix-llm" / "train_aurix.py"

_TRAINING_ARGS = (
    "output_dir num_train_epochs per_device_train_batch_size gradient_accumulation_steps learning_rate fp16 "
    "logging_steps save_steps eval_strategy eval_steps save_total_limit load_best_model_at_end optim "
    "lr_scheduler_type warmup_ratio report_to"
).split()

# (SFTTrainer.__init__ keyword arguments that matter here, extra SFTConfig fields) per trl release
_TRL = {
    "0.11.4": (["model", "args", "train_dataset", "eval_dataset", "tokenizer", "dataset_text_field", "packing",
                "max_seq_length"], ["dataset_text_field", "packing", "max_seq_length"]),
    "0.15.2": (["model", "args", "train_dataset", "eval_dataset", "processing_class"],
               ["dataset_text_field", "max_seq_length", "packing"]),
    "0.19.1": (["model", "args", "train_dataset", "eval_dataset", "processing_class"],
               ["dataset_text_field", "max_length", "packing", "max_seq_length"]),
    "1.19.0": (["model", "args", "train_dataset", "eval_dataset", "processing_class"],
               ["dataset_text_field", "max_length", "packing"]),
}


def _strict_callable(name, params, record):
    """A function that accepts exactly these keyword arguments, like the real trl one, and records the call."""
    src = f"def {name}(self, *, {', '.join(p + '=None' for p in params)}):\n    record.update(locals())\n"
    ns = {"record": record}
    exec(src, ns)
    return ns[name]


def _fake_trl(version):
    trainer_params, config_extra = _TRL[version]
    calls = {"trainer": {}, "config": {}}

    class SFTConfig:
        __init__ = _strict_callable("__init__", _TRAINING_ARGS + config_extra, calls["config"])

    class SFTTrainer:
        __init__ = _strict_callable("__init__", trainer_params, calls["trainer"])

        def train(self):
            calls["trained"] = True

    return types.SimpleNamespace(SFTTrainer=SFTTrainer, SFTConfig=SFTConfig), calls


class _FakeDataset:
    def __init__(self, rows):
        self.rows = rows
        self.column_names = list(rows[0].keys()) if rows else []

    @classmethod
    def from_list(cls, rows):
        return cls(rows)

    def map(self, fn, remove_columns=None):
        return _FakeDataset([fn(r) for r in self.rows])

    def train_test_split(self, test_size, seed):
        cut = max(1, int(len(self.rows) * test_size))
        return {"train": _FakeDataset(self.rows[cut:]), "test": _FakeDataset(self.rows[:cut])}

    def __len__(self):
        return len(self.rows)


def test_every_setting_used_is_defined():
    tree = ast.parse(SCRIPT.read_text(encoding="utf-8"))
    defined = {t.id for node in tree.body if isinstance(node, ast.Assign) for t in node.targets if isinstance(t, ast.Name)}
    used = {n.id for n in ast.walk(tree) if isinstance(n, ast.Name) and isinstance(n.ctx, ast.Load) and n.id.isupper()}
    assert used <= defined, f"settings used but never defined: {sorted(used - defined)}"


@pytest.mark.parametrize("trl_version", sorted(_TRL))
def test_main_dry_run_reaches_training(trl_version, tmp_path, monkeypatch):
    trl, calls = _fake_trl(trl_version)
    stubs = {name: MagicMock(name=name) for name in ("torch", "transformers", "peft")}
    stubs["trl"] = trl
    stubs["datasets"] = types.SimpleNamespace(Dataset=_FakeDataset)
    for name, mod in stubs.items():
        monkeypatch.setitem(sys.modules, name, mod)

    spec = importlib.util.spec_from_file_location("train_aurix_under_test", SCRIPT)
    train = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(train)

    data = tmp_path / "data.jsonl"
    data.write_text("".join(json.dumps({"user": f"q{i}", "aurix": f"a{i}"}) + "\n" for i in range(20)))
    monkeypatch.setattr(train, "DATA_PATH", str(data))
    monkeypatch.setattr(train, "OUTPUT_DIR", str(tmp_path / "out"))
    monkeypatch.setattr(train, "BASE_MODEL", str(tmp_path / "base"))

    train.main()

    assert calls.get("trained"), "trainer.train() was never reached"
    config, trainer = calls["config"], calls["trainer"]
    assert config["gradient_accumulation_steps"] == train.GRAD_ACCUM
    assert config["per_device_train_batch_size"] * config["gradient_accumulation_steps"] == 16
    assert config["fp16"] is True
    seq = config.get("max_length") or config.get("max_seq_length") or trainer.get("max_seq_length")
    assert seq == train.MAX_SEQ_LEN
    assert (config.get("dataset_text_field") or trainer.get("dataset_text_field")) == "text"
    assert (trainer.get("processing_class") or trainer.get("tokenizer")) is not None
